const express = require('express');
const router = express.Router();
const Deployment = require('../models/Deployment');
const { docker } = require('../lib/docker');
const { requireAuth } = require('./repos');

const PREFIX = 'devops-panel-';

// Panel images that no version points to (left over from failed builds or older deploys)
const scan = async () => {
  const [list, referenced, building] = await Promise.all([
    docker.listImages(),
    Deployment.find({ imageTag: { $type: 'string' } }).select('imageTag'),
    Deployment.find({ status: { $in: ['queued', 'building'] } }).select('_id')
  ]);
  const keep = new Set(referenced.map(d => d.imageTag));
  const inFlight = new Set(building.map(d => String(d._id)));

  const images = list.filter(i => (i.RepoTags || []).some(t => t.startsWith(PREFIX)));
  const orphanTags = [];
  let orphanBytes = 0;
  for (const img of images) {
    const panelTags = img.RepoTags.filter(t => t.startsWith(PREFIX));
    // Tag format is devops-panel-<projectId>:<deploymentId>; skip builds that are still running
    const unused = panelTags.filter(t => !keep.has(t) && !inFlight.has(t.split(':')[1]));
    if (unused.length) {
      orphanTags.push(...unused);
      if (unused.length === panelTags.length) orphanBytes += img.Size;
    }
  }
  return { images, orphanTags, orphanBytes, totalBytes: images.reduce((s, i) => s + i.Size, 0) };
};

router.get('/usage', requireAuth, async (req, res) => {
  try {
    const { images, orphanTags, orphanBytes, totalBytes } = await scan();
    res.json({ images: images.length, unused: orphanTags.length, unusedBytes: orphanBytes, totalBytes });
  } catch (err) {
    res.status(500).json({ error: 'Could not read Docker: ' + err.message });
  }
});

router.post('/cleanup', requireAuth, async (req, res) => {
  try {
    const { orphanTags, orphanBytes } = await scan();
    let removed = 0;
    for (const tag of orphanTags) {
      try {
        await docker.getImage(tag).remove(); // refused automatically if a container still uses it
        removed++;
      } catch (err) {
        if (err.statusCode !== 409 && err.statusCode !== 404) console.warn('Cleanup warning:', err.message);
      }
    }
    let pruned = 0;
    try {
      const r = await docker.pruneImages({ filters: { dangling: { true: true } } });
      pruned = r.SpaceReclaimed || 0;
    } catch { /* not critical */ }
    res.json({ removed, freedBytes: orphanBytes + pruned });
  } catch (err) {
    res.status(500).json({ error: 'Cleanup failed: ' + err.message });
  }
});

module.exports = router;