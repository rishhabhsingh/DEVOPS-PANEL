const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Project = require('../models/Project');
const Deployment = require('../models/Deployment');
const { requireAuth } = require('./repos');
const { liveUrlFor } = require('../lib/liveUrl');
const { docker } = require('../lib/docker');
const { deployQueue, decryptEnvVars } = require('../lib/queue');
const { ensureAltPort } = require('../lib/ports');
const { startDeployment, subscribeLogs } = require('../lib/deployService');

// "queued" or "building" records older than this are treated as abandoned (worker was probably offline)
const inProgress = (projectId) => Deployment.exists({
  projectId,
  status: { $in: ['queued', 'building'] },
  createdAt: { $gt: new Date(Date.now() - 15 * 60 * 1000) }
});

router.post('/', requireAuth, async (req, res) => {
  const { projectId } = req.body;
  if (!mongoose.isValidObjectId(projectId)) {
    return res.status(400).json({ error: 'projectId is required' });
  }
  try {
    const project = await Project.findOne({ _id: projectId, userId: req.user._id });
    if (!project) return res.status(404).json({ error: 'Project not found' });
    if (await inProgress(project._id)) {
      return res.status(409).json({ error: 'A deployment is already in progress for this project.' });
    }

    const deployment = await startDeployment({ project, user: req.user, io: req.app.get('io') });
    res.json({
      message: 'Deployment queued',
      deploymentId: deployment._id,
      projectId: project._id,
      version: deployment.version,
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
    }).select('-logs').sort({ createdAt: -1 });
    res.json({ deployments });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch history' });
  }
});

router.post('/rollback', requireAuth, async (req, res) => {
  try {
    const deployment = await Deployment.findOne({ _id: req.body.deploymentId, userId: req.user._id });
    if (!deployment) return res.status(404).json({ error: 'Deployment not found' });
    if (!deployment.imageTag) {
      return res.status(400).json({ error: 'The image for this version was removed, so it cannot be restored.' });
    }
    const project = await Project.findById(deployment.projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    if (await inProgress(project._id)) {
      return res.status(409).json({ error: 'A deployment is in progress. Try again when it finishes.' });
    }

    await ensureAltPort(project);
    // Rollback progress streams to this version's log page
    await subscribeLogs(req.app.get('io'), deployment._id.toString());
    await deployQueue.add('rollback', {
      deploymentId: deployment._id.toString(),
      projectId: project._id.toString(),
      imageTag: deployment.imageTag,
      containerPort: deployment.containerPort || project.containerPort || 3000,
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