const express = require('express');
const crypto = require('crypto');
const dns = require('dns');
const CryptoJS = require('crypto-js');
const router = express.Router();
const Project = require('../models/Project');
const Deployment = require('../models/Deployment');
const { requireAuth } = require('./repos');
const { liveUrlFor } = require('../lib/liveUrl');
const { PRESETS } = require('../lib/presets');
const { docker, containerStates } = require('../lib/docker');
const { deployQueue, decryptEnvVars } = require('../lib/queue');
const { allocate, ensureAltPort } = require('../lib/ports');
const { activeName, allNames } = require('../lib/slots');
const { ensureHook, removeHook, webhookUrl } = require('../lib/githubHooks');

const encrypt = (t) => CryptoJS.AES.encrypt(t, process.env.ENCRYPTION_KEY).toString();
const cleanPath = (p = '') => String(p).replace(/\\/g, '/').split('/').filter(s => s && s !== '.' && s !== '..').join('/');
const oneLine = (v, max = 300) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'app';
const owned = (req) => Project.findOne({ _id: req.params.id, userId: req.user._id }).catch(() => null);

const sanitizeSettings = (b) => {
  const out = {};
  if (b.preset !== undefined) out.preset = PRESETS[b.preset] ? b.preset : 'node';
  ['installCommand', 'buildCommand', 'startCommand'].forEach(k => { if (b[k] !== undefined) out[k] = oneLine(b[k]); });
  if (b.rootDir !== undefined) out.rootDir = cleanPath(b.rootDir);
  if (b.outputDir !== undefined) out.outputDir = cleanPath(b.outputDir);
  if (b.containerPort !== undefined) {
    const n = parseInt(b.containerPort, 10);
    out.containerPort = n >= 1 && n <= 65535 ? n : 3000;
  }
  if (b.nodeVersion !== undefined) out.nodeVersion = ['18', '20', '22'].includes(String(b.nodeVersion)) ? String(b.nodeVersion) : '20';
  if (b.branch !== undefined && /^[\w./-]{1,100}$/.test(b.branch)) out.branch = b.branch;
  if (b.name !== undefined) out.name = oneLine(b.name, 60);
  return out;
};

// ───────── dashboard list ─────────
router.get('/', requireAuth, async (req, res) => {
  try {
    const projects = await Project.find({ userId: req.user._id });
    const states = await containerStates();

    const result = await Promise.all(projects.map(async (p) => {
      const latest = await Deployment.findOne({ projectId: p._id }).sort({ createdAt: -1 });
      const deployCount = await Deployment.countDocuments({ projectId: p._id });
      const startable = await Deployment.exists({
        projectId: p._id,
        status: { $in: ['running', 'stopped'] },
        imageTag: { $exists: true, $ne: null }
      });

      let runtime = 'unknown';
      if (states) {
        const s = states[activeName(p)];
        runtime = s === 'running' ? 'running'
          : s === 'restarting' ? 'crashing'
          : s ? 'stopped'
          : 'none';
      }

      return {
        id: p._id,
        name: p.name || p.repoName,
        repoName: p.repoName,
        repoFullName: p.repoFullName,
        rootDir: p.rootDir,
        branch: p.branch,
        status: latest?.status || p.status,
        runtime,
        canStart: !!startable,
        liveUrl: runtime === 'running' ? liveUrlFor(p.subdomain) : null,
        latestDeploymentId: latest?._id || null,
        deployCount,
        updatedAt: latest?.createdAt || p.createdAt
      };
    }));

    result.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
    res.json({ projects: result });
  } catch (err) {
    console.error('Projects fetch error:', err.message);
    res.status(500).json({ error: 'Failed to fetch projects' });
  }
});

// ───────── create ─────────
router.post('/', requireAuth, async (req, res) => {
  try {
    const { repoFullName, repoName, envVars = [] } = req.body;
    if (!/^[\w.-]+\/[\w.-]+$/.test(repoFullName || '')) {
      return res.status(400).json({ error: 'Invalid repository' });
    }
    const s = sanitizeSettings(req.body);
    const shortName = repoName || repoFullName.split('/')[1];
    const name = s.name || shortName;

    const seen = new Map();
    for (const e of envVars) {
      const key = String(e.key || '').trim().toUpperCase();
      if (/^[A-Z_][A-Z0-9_]*$/.test(key)) seen.set(key, String(e.value ?? ''));
    }

    const [port, altPort] = await allocate(2);
    const project = await Project.create({
      userId: req.user._id,
      repoName: shortName,
      repoFullName,
      ...s,
      name,
      port,
      altPort,
      activeSlot: 'a',
      subdomain: `${slugify(name)}-${crypto.randomBytes(2).toString('hex')}`,
      envVars: [...seen].map(([key, value]) => ({ key, value: encrypt(value) }))
    });
    res.status(201).json({ projectId: project._id });
  } catch (err) {
    console.error('Create project error:', err.message);
    res.status(500).json({ error: 'Failed to create project' });
  }
});

// ───────── settings ─────────
router.get('/:id', requireAuth, async (req, res) => {
  const p = await owned(req);
  if (!p) return res.status(404).json({ error: 'Project not found' });
  res.json({
    project: {
      id: p._id, name: p.name || p.repoName, repoFullName: p.repoFullName, branch: p.branch,
      rootDir: p.rootDir, preset: p.preset, installCommand: p.installCommand,
      buildCommand: p.buildCommand, startCommand: p.startCommand, outputDir: p.outputDir,
      containerPort: p.containerPort, nodeVersion: p.nodeVersion
    },
    presets: PRESETS
  });
});

router.patch('/:id', requireAuth, async (req, res) => {
  try {
    const p = await owned(req);
    if (!p) return res.status(404).json({ error: 'Project not found' });
    Object.assign(p, sanitizeSettings(req.body), { updatedAt: new Date() });
    await p.save();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to save settings' });
  }
});

// ───────── stop / start ─────────
router.post('/:id/stop', requireAuth, async (req, res) => {
  try {
    const p = await owned(req);
    if (!p) return res.status(404).json({ error: 'Project not found' });

    try {
      await docker.getContainer(activeName(p)).stop({ t: 5 });
    } catch (err) {
      if (err.statusCode !== 304 && err.statusCode !== 404) throw err; // already stopped, or gone
    }
    await Deployment.updateMany({ projectId: p._id, status: 'running' }, { $set: { status: 'stopped' } });
    p.status = 'stopped';
    await p.save();
    res.json({ ok: true });
  } catch (err) {
    console.error('Stop error:', err.message);
    res.status(500).json({ error: 'Failed to stop: ' + err.message });
  }
});

router.post('/:id/start', requireAuth, async (req, res) => {
  try {
    const p = await owned(req);
    if (!p) return res.status(404).json({ error: 'Project not found' });

    const target = await Deployment.findOne({
      projectId: p._id,
      status: { $in: ['running', 'stopped'] },
      imageTag: { $exists: true, $ne: null }
    }).sort({ createdAt: -1 });
    if (!target) {
      return res.status(400).json({ error: 'No working version to start. Redeploy the project instead.' });
    }

    try {
      await docker.getContainer(activeName(p)).start();
    } catch (err) {
      if (err.statusCode === 404) {
        // The container is gone: recreate it from the saved image
        await ensureAltPort(p);
        await deployQueue.add('rollback', {
          deploymentId: target._id.toString(),
          projectId: p._id.toString(),
          imageTag: target.imageTag,
          containerPort: target.containerPort || p.containerPort || 3000,
          envVars: decryptEnvVars(p.envVars)
        });
        return res.json({ ok: true, queued: true });
      }
      if (err.statusCode !== 304) throw err; // 304 means it was already running
    }

    await Deployment.updateOne({ _id: target._id }, { $set: { status: 'running' } });
    p.status = 'running';
    await p.save();
    res.json({ ok: true });
  } catch (err) {
    console.error('Start error:', err.message);
    res.status(500).json({ error: 'Failed to start: ' + err.message });
  }
});

// ───────── delete project ─────────
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const p = await owned(req);
    if (!p) return res.status(404).json({ error: 'Project not found' });

    const building = await Deployment.exists({
      projectId: p._id,
      status: { $in: ['queued', 'building'] },
      createdAt: { $gt: new Date(Date.now() - 15 * 60 * 1000) }
    });
    if (building) return res.status(409).json({ error: 'A deployment is in progress. Wait for it to finish.' });

    for (const name of allNames(p)) {
      await docker.getContainer(name).remove({ force: true }).catch(() => {});
    }
    const deployments = await Deployment.find({ projectId: p._id });
    for (const d of deployments) {
      if (d.imageTag) await docker.getImage(d.imageTag).remove({ force: true }).catch(() => {});
    }

    // Remove the GitHub webhook if no other project of this user still needs it
    if (p.autoDeploy && p.webhookId) {
      const others = await Project.exists({
        _id: { $ne: p._id }, userId: p.userId, repoFullName: p.repoFullName, autoDeploy: true
      });
      if (!others) await removeHook(req.user, p.repoFullName, p.webhookId).catch(() => {});
    }

    await Deployment.deleteMany({ projectId: p._id });
    await p.deleteOne();
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete project error:', err.message);
    res.status(500).json({ error: 'Failed to delete project' });
  }
});

// ───────── auto-deploy on git push ─────────
router.get('/:id/auto-deploy', requireAuth, async (req, res) => {
  const p = await owned(req);
  if (!p) return res.status(404).json({ error: 'Project not found' });
  res.json({
    enabled: !!p.autoDeploy,
    branch: p.branch,
    webhookUrl: webhookUrl(),
    secretConfigured: !!process.env.GITHUB_WEBHOOK_SECRET
  });
});

router.post('/:id/auto-deploy', requireAuth, async (req, res) => {
  try {
    const p = await owned(req);
    if (!p) return res.status(404).json({ error: 'Project not found' });
    const enabled = !!req.body.enabled;
    const manual = !!req.body.manual;

    if (enabled) {
      const url = webhookUrl();
      if (!url) {
        return res.status(400).json({ error: 'Set PUBLIC_BASE_URL in backend/.env first. GitHub needs a public address to call.' });
      }
      if (!process.env.GITHUB_WEBHOOK_SECRET) {
        return res.status(400).json({ error: 'Set GITHUB_WEBHOOK_SECRET in backend/.env first, then restart the backend.' });
      }
      if (!manual) {
        try {
          p.webhookId = await ensureHook(req.user, p.repoFullName, url);
        } catch (err) {
          const status = err.response?.status;
          return res.status(400).json({
            error: `GitHub would not let me create the webhook (${status || err.message}). You need admin access to the repository. You can add it yourself in the repository's Settings, Webhooks, then press "I added it myself".`,
            canAddManually: true
          });
        }
      }
      p.autoDeploy = true;
    } else {
      p.autoDeploy = false;
      if (p.webhookId) {
        const others = await Project.exists({
          _id: { $ne: p._id }, userId: p.userId, repoFullName: p.repoFullName, autoDeploy: true
        });
        if (!others) await removeHook(req.user, p.repoFullName, p.webhookId).catch(() => {});
      }
      p.webhookId = undefined;
    }
    await p.save();
    res.json({ ok: true, enabled: p.autoDeploy });
  } catch (err) {
    console.error('Auto-deploy error:', err.message);
    res.status(500).json({ error: 'Failed to update auto-deploy' });
  }
});

// ───────── custom domains ─────────
const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const trimDot = (s) => String(s).toLowerCase().replace(/\.$/, '');

const reservedHost = (host) => {
  const base = trimDot(process.env.BASE_DOMAIN || '');
  if (base && (host === base || host.endsWith(`.${base}`))) return true;
  try {
    if (process.env.PUBLIC_BASE_URL && trimDot(new URL(process.env.PUBLIC_BASE_URL).hostname) === host) return true;
  } catch { /* ignore a malformed PUBLIC_BASE_URL */ }
  return false;
};

const checkDns = async (host) => {
  if (host.endsWith('.localhost')) {
    return { status: 'local', detail: 'Resolves to this machine automatically. Open it on port 8080.' };
  }
  const resolver = new dns.promises.Resolver({ timeout: 3000, tries: 1 });
  let cname = [];
  let a = [];
  try { cname = await resolver.resolveCname(host); } catch { /* no CNAME */ }
  try { a = await resolver.resolve4(host); } catch { /* no A record */ }
  if (!cname.length && !a.length) return { status: 'pending', detail: 'No DNS record found yet.' };

  const target = trimDot(process.env.DOMAIN_CNAME_TARGET || '');
  if (target) {
    return cname.some(c => trimDot(c) === target)
      ? { status: 'ok', detail: `Points to ${target}.` }
      : { status: 'mismatch', detail: `Points to ${[...cname, ...a].join(', ')}, expected ${target}.` };
  }
  return { status: 'found', detail: `Resolves to ${[...cname, ...a].join(', ')}.` };
};

router.get('/:id/domains', requireAuth, async (req, res) => {
  const p = await owned(req);
  if (!p) return res.status(404).json({ error: 'Project not found' });
  const domains = await Promise.all(
    (p.customDomains || []).map(async d => ({ host: d.host, ...(await checkDns(d.host)) }))
  );
  res.json({ domains, target: process.env.DOMAIN_CNAME_TARGET || null });
});

router.post('/:id/domains', requireAuth, async (req, res) => {
  try {
    const p = await owned(req);
    if (!p) return res.status(404).json({ error: 'Project not found' });

    const host = trimDot(String(req.body.host || '').trim());
    if (!HOST_RE.test(host)) return res.status(400).json({ error: 'Enter a valid domain such as app.example.com' });
    if (reservedHost(host)) return res.status(400).json({ error: 'That address belongs to the platform itself.' });
    if ((p.customDomains || []).some(d => d.host === host)) return res.json({ ok: true });
    if ((p.customDomains || []).length >= 5) return res.status(400).json({ error: 'At most 5 domains per project.' });

    const taken = await Project.exists({ _id: { $ne: p._id }, 'customDomains.host': host });
    if (taken) return res.status(409).json({ error: 'That domain is already used by another project.' });

    p.customDomains.push({ host });
    await p.save();
    res.status(201).json({ ok: true });
  } catch (err) {
    console.error('Add domain error:', err.message);
    res.status(500).json({ error: 'Failed to add domain' });
  }
});

router.delete('/:id/domains/:host', requireAuth, async (req, res) => {
  try {
    const p = await owned(req);
    if (!p) return res.status(404).json({ error: 'Project not found' });
    const host = trimDot(req.params.host);
    p.customDomains = (p.customDomains || []).filter(d => d.host !== host);
    await p.save();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to remove domain' });
  }
});

module.exports = router;