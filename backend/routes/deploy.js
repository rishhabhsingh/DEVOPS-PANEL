const express = require('express');
const router = express.Router();
const { Queue } = require('bullmq');
const IORedis = require('ioredis');
const CryptoJS = require('crypto-js');
const mongoose = require('mongoose');
const Project = require('../models/Project');
const Deployment = require('../models/Deployment');
const { requireAuth } = require('./repos');
const { liveUrlFor } = require('../lib/liveUrl');
const { docker } = require('../lib/docker');
require('dotenv').config();

const REDIS = { host: '127.0.0.1', port: 6379 };
const deployQueue = new Queue('deployments', { connection: REDIS });

const decrypt = (c) => CryptoJS.AES.decrypt(c, process.env.ENCRYPTION_KEY).toString(CryptoJS.enc.Utf8);
const decryptEnvVars = (envVars = []) => envVars.map(ev => ({ key: ev.key, value: decrypt(ev.value) }));

router.post('/', requireAuth, async (req, res) => {
  const { projectId } = req.body;
  if (!mongoose.isValidObjectId(projectId)) {
    return res.status(400).json({ error: 'projectId is required' });
  }
  try {
    const project = await Project.findOne({ _id: projectId, userId: req.user._id });
    if (!project) return res.status(404).json({ error: 'Project not found' });

    project.status = 'deploying';
    await project.save();

    const version = (await Deployment.countDocuments({ projectId: project._id })) + 1;
    const deployment = await Deployment.create({
      projectId: project._id, userId: req.user._id, version, status: 'queued'
    });
    const deploymentId = deployment._id.toString();
    const io = req.app.get('io');

    // Subscribe BEFORE queueing so no early log line is missed
    const subscriber = new IORedis(REDIS);
    subscriber.on('error', (e) => console.error('Redis subscriber error:', e.message));
    subscriber.subscribe(`logs:${deploymentId}`);
    subscriber.on('message', (_channel, message) => {
      try {
        const data = JSON.parse(message);
        io.to(`deployment:${deploymentId}`).emit('log', data);
        if (data.type === 'done' || data.type === 'error') subscriber.quit().catch(() => {});
      } catch (e) {
        console.error('Log parse error:', e.message);
      }
    });
    setTimeout(() => subscriber.quit().catch(() => {}), 30 * 60 * 1000); // safety net

    await deployQueue.add('deploy', {
      deploymentId,
      projectId: project._id.toString(),
      repoFullName: project.repoFullName,
      branch: project.branch,
      githubToken: decrypt(req.user.githubAccessToken),
      port: project.port,
      envVars: decryptEnvVars(project.envVars),
      settings: {
        rootDir: project.rootDir,
        preset: project.preset,
        installCommand: project.installCommand,
        buildCommand: project.buildCommand,
        startCommand: project.startCommand,
        outputDir: project.outputDir,
        containerPort: project.containerPort,
        nodeVersion: project.nodeVersion
      }
    });

    res.json({
      message: 'Deployment queued',
      deploymentId: deployment._id,
      projectId: project._id,
      version,
      status: 'queued'
    });
  } catch (err) {
    console.error('Deploy error:', err.message);
    res.status(500).json({ error: 'Failed to queue deployment' });
  }
});

router.get('/detail/:deploymentId', requireAuth, async (req, res) => {
  try {
    const d = await Deployment.findOne({ _id: req.params.deploymentId, userId: req.user._id });
    if (!d) return res.status(404).json({ error: 'Not found' });
    const project = await Project.findById(d.projectId);
    res.json({
      status: d.status,
      logs: d.logs,
      createdAt: d.createdAt,
      imageTag: d.imageTag,
      port: d.port,
      liveUrl: project ? liveUrlFor(project.subdomain) : null
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/:projectId/history', requireAuth, async (req, res) => {
  try {
    const deployments = await Deployment.find({
      projectId: req.params.projectId, userId: req.user._id
    }).sort({ createdAt: -1 });
    res.json({ deployments });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch history' });
  }
});

router.post('/rollback', requireAuth, async (req, res) => {
  try {
    const deployment = await Deployment.findOne({ _id: req.body.deploymentId, userId: req.user._id });
    if (!deployment) return res.status(404).json({ error: 'Deployment not found' });
    if (!deployment.imageTag) return res.status(400).json({ error: 'This version has no saved image' });

    const project = await Project.findById(deployment.projectId);
    await deployQueue.add('rollback', {
      deploymentId: deployment._id.toString(),
      projectId: project._id.toString(),
      imageTag: deployment.imageTag,
      port: project.port,
      containerPort: deployment.containerPort || 3000,
      envVars: decryptEnvVars(project.envVars)
    });
    res.json({ message: 'Rollback queued', targetVersion: deployment.version });
  } catch (err) {
    console.error('Rollback error:', err.message);
    res.status(500).json({ error: 'Failed to queue rollback' });
  }
});

// DELETE /deploy/:deploymentId: delete one version and its image
router.delete('/:deploymentId', requireAuth, async (req, res) => {
  try {
    const d = await Deployment.findOne({ _id: req.params.deploymentId, userId: req.user._id });
    if (!d) return res.status(404).json({ error: 'Version not found' });

    if (d.status === 'running') {
      return res.status(409).json({ error: 'This version is live. Stop the project or roll back to another version first.' });
    }
    if (['queued', 'building'].includes(d.status)) {
      return res.status(409).json({ error: 'This version is still building.' });
    }

    if (d.imageTag) {
      try {
        await docker.getImage(d.imageTag).remove();
      } catch (err) {
        if (err.statusCode === 409) {
          return res.status(409).json({ error: 'That image is still used by a container. Delete or replace the container first.' });
        }
        if (err.statusCode !== 404) console.warn('Image removal warning:', err.message);
      }
    }
    await d.deleteOne();
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete version error:', err.message);
    res.status(500).json({ error: 'Failed to delete version' });
  }
});

module.exports = router;