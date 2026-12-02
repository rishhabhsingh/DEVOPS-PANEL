const express = require('express');
const router = express.Router();
const Project = require('../models/Project');
const Deployment = require('../models/Deployment');
const { requireAuth } = require('./repos');
const { liveUrlFor } = require('../lib/liveUrl');

// GET /projects — everything this user has deployed, with live status
router.get('/', requireAuth, async (req, res) => {
  try {
    const projects = await Project.find({ userId: req.user._id });

    const result = await Promise.all(projects.map(async (p) => {
      const latest = await Deployment.findOne({ projectId: p._id }).sort({ createdAt: -1 });
      // "Live" is derived from deployment state: a failed new build leaves the old container running
      const live = await Deployment.findOne({ projectId: p._id, status: 'running' });
      const deployCount = await Deployment.countDocuments({ projectId: p._id });

      return {
        id: p._id,
        repoName: p.repoName,
        repoFullName: p.repoFullName,
        branch: p.branch,
        status: latest?.status || p.status,
        liveUrl: live ? liveUrlFor(p.subdomain) : null,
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

module.exports = router;