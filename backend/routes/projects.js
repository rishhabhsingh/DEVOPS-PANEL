const express = require('express');
const crypto = require('crypto');
const CryptoJS = require('crypto-js');
const router = express.Router();
const Project = require('../models/Project');
const Deployment = require('../models/Deployment');
const { requireAuth } = require('./repos');
const { liveUrlFor } = require('../lib/liveUrl');
const { PRESETS } = require('../lib/presets');
const { docker, containerStates } = require('../lib/docker');
const { deployQueue, decryptEnvVars } = require('../lib/queue');

const encrypt = (t) => CryptoJS.AES.encrypt(t, process.env.ENCRYPTION_KEY).toString();
const cleanPath = (p = '') => String(p).replace(/\\/g, '/').split('/').filter(s => s && s !== '.' && s !== '..').join('/');
const oneLine = (v, max = 300) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'app';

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

const getNextPort = async () => {
  const last = await Project.findOne({ port: { $exists: true } }).sort({ port: -1 });
  return last ? last.port + 1 : 4001;
};

// GET /projects: dashboard list, with the real container state from Docker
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
        const s = states[`project-${p._id}`];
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

// POST /projects: create a project from the Configure page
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

    const project = await Project.create({
      userId: req.user._id,
      repoName: shortName,
      repoFullName,
      ...s,
      name,
      port: await getNextPort(),
      subdomain: `${slugify(name)}-${crypto.randomBytes(2).toString('hex')}`,
      envVars: [...seen].map(([key, value]) => ({ key, value: encrypt(value) }))
    });
    res.status(201).json({ projectId: project._id });
  } catch (err) {
    console.error('Create project error:', err.message);
    res.status(500).json({ error: 'Failed to create project' });
  }
});

// GET /projects/:id: settings for the settings page
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const p = await Project.findOne({ _id: req.params.id, userId: req.user._id });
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
  } catch {
    res.status(404).json({ error: 'Project not found' });
  }
});

// PATCH /projects/:id: save edited settings (applied on the next deploy)
router.patch('/:id', requireAuth, async (req, res) => {
  try {
    const p = await Project.findOne({ _id: req.params.id, userId: req.user._id });
    if (!p) return res.status(404).json({ error: 'Project not found' });
    Object.assign(p, sanitizeSettings(req.body), { updatedAt: new Date() });
    await p.save();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to save settings' });
  }
});

// POST /projects/:id/stop
router.post('/:id/stop', requireAuth, async (req, res) => {
  try {
    const p = await Project.findOne({ _id: req.params.id, userId: req.user._id });
    if (!p) return res.status(404).json({ error: 'Project not found' });

    try {
      await docker.getContainer(`project-${p._id}`).stop({ t: 5 });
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

// POST /projects/:id/start: restart the last working version
router.post('/:id/start', requireAuth, async (req, res) => {
  try {
    const p = await Project.findOne({ _id: req.params.id, userId: req.user._id });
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
      await docker.getContainer(`project-${p._id}`).start();
    } catch (err) {
      if (err.statusCode === 404) {
        // The container is gone (for example after a failed redeploy): recreate it from the saved image
        await deployQueue.add('rollback', {
          deploymentId: target._id.toString(),
          projectId: p._id.toString(),
          imageTag: target.imageTag,
          port: p.port,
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

// DELETE /projects/:id: remove the container, every image, and all records
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const p = await Project.findOne({ _id: req.params.id, userId: req.user._id });
    if (!p) return res.status(404).json({ error: 'Project not found' });

    // Ignore stale "queued" records from more than 15 minutes ago (worker was probably offline)
    const building = await Deployment.exists({
      projectId: p._id,
      status: { $in: ['queued', 'building'] },
      createdAt: { $gt: new Date(Date.now() - 15 * 60 * 1000) }
    });
    if (building) return res.status(409).json({ error: 'A deployment is in progress. Wait for it to finish.' });

    await docker.getContainer(`project-${p._id}`).remove({ force: true }).catch(() => {});
    const deployments = await Deployment.find({ projectId: p._id });
    for (const d of deployments) {
      if (d.imageTag) await docker.getImage(d.imageTag).remove({ force: true }).catch(() => {});
    }
    await Deployment.deleteMany({ projectId: p._id });
    await p.deleteOne();
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete project error:', err.message);
    res.status(500).json({ error: 'Failed to delete project' });
  }
});

module.exports = router;