const Project = require('../models/Project');
const Counter = require('../models/Counter');

const maxPort = async () => {
  const a = await Project.findOne().sort({ port: -1 }).select('port');
  const b = await Project.findOne({ altPort: { $exists: true } }).sort({ altPort: -1 }).select('altPort');
  return Math.max(4000, a?.port || 0, b?.altPort || 0);
};

// Atomic counter, so two imports at the same moment never receive the same port
const allocate = async (n) => {
  await Counter.updateOne({ _id: 'ports' }, { $max: { seq: await maxPort() } }, { upsert: true });
  const doc = await Counter.findOneAndUpdate({ _id: 'ports' }, { $inc: { seq: n } }, { new: true });
  const first = doc.seq - n + 1;
  return Array.from({ length: n }, (_, i) => first + i);
};

// Projects created before this change only have one port; they get a second on their next deploy
const ensureAltPort = async (project) => {
  if (!project.altPort) {
    [project.altPort] = await allocate(1);
    await project.save();
  }
  return project;
};

module.exports = { allocate, ensureAltPort };