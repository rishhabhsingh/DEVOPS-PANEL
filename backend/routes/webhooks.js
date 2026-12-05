const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const Project = require('../models/Project');
const Deployment = require('../models/Deployment');
const User = require('../models/User');
const { startDeployment } = require('../lib/deployService');

// GitHub's raw body is needed to check the signature, and push payloads can be large
router.use(express.json({ limit: '10mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));

const seen = new Set();
const remember = (id) => {
  seen.add(id);
  if (seen.size > 200) seen.delete(seen.values().next().value);
};

const validSignature = (req) => {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  const header = req.headers['x-hub-signature-256'];
  if (!secret || !header || !req.rawBody) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex');
  const a = Buffer.from(String(header));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// In a monorepo, ignore pushes that did not touch this project's folder
const touchesProject = (project, commits = []) => {
  const root = (project.rootDir || '').replace(/^\/+|\/+$/g, '');
  if (!root || commits.length === 0 || commits.length >= 20) return true; // payload is capped at 20 commits
  return commits.some(c =>
    [...(c.added || []), ...(c.modified || []), ...(c.removed || [])].some(f => f.startsWith(`${root}/`))
  );
};

router.post('/github', async (req, res) => {
  if (!validSignature(req)) return res.status(401).json({ error: 'Invalid signature' });

  const event = req.headers['x-github-event'];
  const delivery = req.headers['x-github-delivery'];
  if (event === 'ping') return res.json({ ok: true });
  if (event !== 'push') return res.status(202).json({ ignored: event });
  if (delivery && seen.has(delivery)) return res.json({ duplicate: true });
  if (delivery) remember(delivery);

  const { ref, repository, deleted, head_commit: head, commits } = req.body;
  if (deleted || !ref?.startsWith('refs/heads/') || !repository?.full_name) {
    return res.status(202).json({ ignored: 'not a branch push' });
  }
  const branch = ref.slice('refs/heads/'.length);

  // GitHub gives up after 10 seconds, so answer now and deploy in the background
  res.status(202).json({ accepted: true });

  try {
    const candidates = await Project.find({ autoDeploy: true, branch });
    const matching = candidates.filter(
      p => p.repoFullName.toLowerCase() === repository.full_name.toLowerCase()
    );

    for (const project of matching) {
      if (!touchesProject(project, commits)) continue;

      // A queued deploy has not cloned yet, so it will pick up this push anyway
      const waiting = await Deployment.exists({
        projectId: project._id,
        status: 'queued',
        createdAt: { $gt: new Date(Date.now() - 15 * 60 * 1000) }
      });
      if (waiting) continue;

      const user = await User.findById(project.userId);
      if (!user) continue;

      await startDeployment({
        project,
        user,
        io: req.app.get('io'),
        trigger: 'webhook',
        commit: { hash: head?.id, message: head?.message?.split('\n')[0]?.slice(0, 200) }
      });
      console.log(`Auto-deploy queued for ${project.name || project.repoName}`);
    }
  } catch (err) {
    console.error('Webhook handling error:', err.message);
  }
});

module.exports = router;