const express = require('express');
const axios = require('axios');
const CryptoJS = require('crypto-js');
const router = express.Router();
const { requireAuth } = require('./repos');
const { PRESETS, detectPreset } = require('../lib/presets');

const decrypt = (c) => CryptoJS.AES.decrypt(c, process.env.ENCRYPTION_KEY).toString(CryptoJS.enc.Utf8);
const validRepo = (r) => /^[\w.-]+\/[\w.-]+$/.test(r || '');
const cleanPath = (p = '') => String(p).replace(/\\/g, '/').split('/').filter(s => s && s !== '.' && s !== '..').join('/');
const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');
const pickNode = (pkg) => {
  const m = String(pkg?.engines?.node || '').match(/\d+/);
  return m && ['18', '20', '22'].includes(m[0]) ? m[0] : '20';
};

const github = (user) => axios.create({
  baseURL: 'https://api.github.com',
  headers: { Authorization: `Bearer ${decrypt(user.githubAccessToken)}`, Accept: 'application/vnd.github+json' }
});
const fail = (res, err) =>
  res.status(err.response?.status || 500).json({ error: err.response?.data?.message || err.message });

router.get('/branches', requireAuth, async (req, res) => {
  const { repo } = req.query;
  if (!validRepo(repo)) return res.status(400).json({ error: 'Invalid repo' });
  try {
    const api = github(req.user);
    const [info, br] = await Promise.all([
      api.get(`/repos/${repo}`),
      api.get(`/repos/${repo}/branches`, { params: { per_page: 100 } })
    ]);
    res.json({ defaultBranch: info.data.default_branch, branches: br.data.map(b => b.name) });
  } catch (err) { fail(res, err); }
});

router.get('/inspect', requireAuth, async (req, res) => {
  const { repo, branch } = req.query;
  const dir = cleanPath(req.query.path);
  if (!validRepo(repo)) return res.status(400).json({ error: 'Invalid repo' });
  try {
    const api = github(req.user);
    const { data } = await api.get(`/repos/${repo}/contents${dir ? '/' + encPath(dir) : ''}`, { params: { ref: branch } });
    const items = Array.isArray(data) ? data : [];
    const dirs = items.filter(i => i.type === 'dir' && !i.name.startsWith('.') && i.name !== 'node_modules').map(i => i.name).sort();
    const files = items.filter(i => i.type === 'file').map(i => i.name);

    const raw = async (file) => (await api.get(`/repos/${repo}/contents/${encPath(dir ? `${dir}/${file}` : file)}`, {
      params: { ref: branch }, headers: { Accept: 'application/vnd.github.raw+json' }, responseType: 'text'
    })).data;

    let pkg = null;
    if (files.includes('package.json')) {
      try { pkg = JSON.parse(await raw('package.json')); } catch { pkg = null; }
    }

    const preset = detectPreset({ files, pkg });
    const { label, ...base } = PRESETS[preset];
    const settings = { ...base, nodeVersion: pickNode(pkg) };
    const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };

    if (preset === 'spa' && deps['react-scripts']) settings.outputDir = 'build';
    if (settings.buildCommand && !pkg?.scripts?.build) settings.buildCommand = '';
    if (preset === 'node') {
      if (pkg?.scripts?.build && (deps.typescript || deps['@nestjs/core'])) settings.buildCommand = 'npm run build';
      if (!pkg?.scripts?.start) {
        settings.startCommand = ['index.js', 'server.js', 'app.js', 'main.js']
          .map(f => files.includes(f) && `node ${f}`).find(Boolean) || 'npm start';
      }
    }
    if (preset === 'dockerfile') {
      try {
        const exposes = [...(await raw('Dockerfile')).matchAll(/^\s*EXPOSE\s+(\d+)/gim)];
        if (exposes.length) settings.containerPort = Number(exposes[exposes.length - 1][1]);
      } catch { /* keep default port */ }
    }

    res.json({
      path: dir, dirs, preset, settings, presets: PRESETS,
      recognized: !!pkg || ['Dockerfile', 'requirements.txt', 'index.html'].some(f => files.includes(f))
    });
  } catch (err) { fail(res, err); }
});

module.exports = router;