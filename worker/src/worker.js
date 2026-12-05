const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { Worker } = require('bullmq');
const IORedis = require('ioredis');
const mongoose = require('mongoose');
const { deployProject, retireSlot, otherSlot } = require('./deploy');
const { rollbackDeployment } = require('./rollback');
const { pruneProjectImages } = require('./cleanup');

const REDIS = { host: '127.0.0.1', port: 6379 };
const publisher = new IORedis(REDIS);
const KEEP_VERSIONS = Math.max(2, parseInt(process.env.KEEP_VERSIONS || '5', 10));

// Strip GitHub tokens and terminal colour codes from anything that gets saved or shown
const TOKEN_PATTERN = /(gh[opsu]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g;
const ANSI_PATTERN = /\u001b\[[0-9;]*[A-Za-z]/g;
const redact = (text) => String(text).replace(TOKEN_PATTERN, '***');

const oid = (id) => new mongoose.Types.ObjectId(id);
const deploymentsCol = () => mongoose.connection.collection('deployments');
const projectsCol = () => mongoose.connection.collection('projects');

const publishLog = (deploymentId, message, type = 'log') => {
  if (!deploymentId) return;
  publisher.publish(`logs:${deploymentId}`, JSON.stringify({
    deploymentId, message, type, timestamp: new Date().toISOString()
  }));
};

const processJob = async (job) => {
  const { deploymentId, projectId } = job.data;
  const isDeploy = job.name === 'deploy';
  const buffer = [];
  const meta = {};
  let timer;

  const scrub = (text) => {
    let out = redact(String(text).replace(ANSI_PATTERN, ''));
    if (job.data.githubToken) out = out.split(job.data.githubToken).join('***');
    return out;
  };

  // Save logs in batches so a page refresh doesn't lose them
  const flush = async () => {
    if (!isDeploy || buffer.length === 0) return;
    const batch = buffer.splice(0, buffer.length);
    await deploymentsCol()
      .updateOne({ _id: oid(deploymentId) }, { $push: { logs: { $each: batch, $slice: -500 } } })
      .catch((e) => console.error('Log flush failed:', e.message));
  };

  const log = (message) => {
    const clean = scrub(message);
    console.log(`[${deploymentId}] ${clean}`);
    buffer.push(clean);
    publishLog(deploymentId, clean, 'log');
  };

  const commitFields = () => ({
    ...(meta.commitHash && { commitHash: meta.commitHash }),
    ...(meta.commitMessage && { commitMessage: scrub(meta.commitMessage) })
  });

  try {
    // Read the project's slot state NOW, not when the job was queued, so back-to-back jobs never collide
    const project = await projectsCol().findOne({ _id: oid(projectId) });
    if (!project) throw new Error('This project no longer exists');
    if (!project.altPort) throw new Error('This project has no second port yet. Redeploy it from the dashboard.');
    const slotState = {
      activeSlot: project.activeSlot === 'b' ? 'b' : 'a',
      port: project.port,
      altPort: project.altPort
    };
    const data = { ...job.data, slotState };

    timer = setInterval(flush, 1000);

    let slot, port, containerPort, imageTag;
    if (isDeploy) {
      await deploymentsCol().updateOne({ _id: oid(deploymentId) }, { $set: { status: 'building' } });
      ({ slot, port, containerPort, imageTag } = await deployProject(data, log, meta));
    } else {
      ({ slot, port } = await rollbackDeployment(data, log));
    }

    // This is the moment traffic switches: the proxy reads activeSlot from this document
    await projectsCol().updateOne(
      { _id: oid(projectId) },
      { $set: { activeSlot: slot, status: 'running', updatedAt: new Date() } }
    );
    await deploymentsCol().updateMany(
      { projectId: oid(projectId), status: 'running', _id: { $ne: oid(deploymentId) } },
      { $set: { status: 'superseded' } }
    );
    await deploymentsCol().updateOne(
      { _id: oid(deploymentId) },
      { $set: { status: 'running', port, ...(isDeploy ? { imageTag, containerPort, ...commitFields() } : {}) } }
    );
    log(`Traffic now goes to the new version (port ${port})`);

    await retireSlot({ projectId, slotState, slot: otherSlot(slot) }, log);

    const removed = await pruneProjectImages({
      deploymentsCol, projectId: oid(projectId), keep: KEEP_VERSIONS, log
    });
    if (removed) log(`Cleaned up ${removed} old image${removed === 1 ? '' : 's'}`);

    clearInterval(timer);
    await flush();
    publishLog(deploymentId, 'Deployment complete ✓', 'done'); // always the last event
  } catch (err) {
    clearInterval(timer);
    await flush();

    if (isDeploy) {
      await deploymentsCol().updateOne(
        { _id: oid(deploymentId) },
        { $set: { status: 'failed', errorMessage: scrub(err.message), ...commitFields() } }
      );
      // A failed deploy never replaced the live version, so the project may still be running
      const stillLive = await deploymentsCol().findOne({ projectId: oid(projectId), status: 'running' });
      await projectsCol().updateOne(
        { _id: oid(projectId) },
        { $set: { status: stillLive ? 'running' : 'failed' } }
      );
    }

    publishLog(deploymentId, 'Deployment failed ✗', 'error');
    throw err;
  }
};

const start = async () => {
  await mongoose.connect(process.env.MONGO_URI);
  console.log('Worker connected to MongoDB');

  const worker = new Worker('deployments', processJob, { connection: REDIS });
  worker.on('completed', (job) => console.log(`Job ${job.id} completed`));
  worker.on('failed', (job, err) => console.error(`Job ${job?.id} failed: ${redact(err.message)}`));

  console.log('Worker started — waiting for deploy jobs...');
};

start().catch((e) => {
  console.error('Worker startup failed:', e.message);
  process.exit(1);
});