const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { Worker } = require('bullmq');
const IORedis = require('ioredis');
const mongoose = require('mongoose');
const { deployProject } = require('./deploy');
const { rollbackDeployment } = require('./rollback');
const ANSI_PATTERN = /\u001b\[[0-9;]*[A-Za-z]/g;

const REDIS = { host: '127.0.0.1', port: 6379 };
const publisher = new IORedis(REDIS);

// Strip GitHub tokens from anything that gets logged or shown to the browser
const TOKEN_PATTERN = /(gh[opsu]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g;
const redact = (text) => String(text).replace(TOKEN_PATTERN, '***');

const oid = (id) => new mongoose.Types.ObjectId(id);
const deploymentsCol = () => mongoose.connection.collection('deployments');
const projectsCol = () => mongoose.connection.collection('projects');

const publishLog = (deploymentId, message, type = 'log') => {
  if (!deploymentId) return;
  publisher.publish(`logs:${deploymentId}`, JSON.stringify({
    deploymentId,
    message,
    type,
    timestamp: new Date().toISOString()
  }));
};

const processJob = async (job) => {
  const { deploymentId, projectId } = job.data;
  const isDeploy = job.name === 'deploy';
  const buffer = [];

  const scrub = (text) => {
    let out = redact(String(text).replace(ANSI_PATTERN, ''));
    if (job.data.githubToken) out = out.split(job.data.githubToken).join('***');
    return out;
  };

  // Save logs to MongoDB in batches so a page refresh doesn't lose them
  const flush = async () => {
    if (!isDeploy || buffer.length === 0) return;
    const batch = buffer.splice(0, buffer.length);
    await deploymentsCol()
      .updateOne(
        { _id: oid(deploymentId) },
        { $push: { logs: { $each: batch, $slice: -500 } } }
      )
      .catch((e) => console.error('Log flush failed:', e.message));
  };
  const timer = setInterval(flush, 1000);

  const log = (message) => {
    const clean = scrub(message);
    console.log(`[${deploymentId}] ${clean}`);
    buffer.push(clean);
    publishLog(deploymentId, clean, 'log');
  };

  try {
    if (isDeploy) {
      await deploymentsCol().updateOne(
        { _id: oid(deploymentId) },
        { $set: { status: 'building' } }
      );

      const result = await deployProject(job.data, log);

      clearInterval(timer);
      await flush();

      // Older running versions become "superseded"
      await deploymentsCol().updateMany(
        { projectId: oid(projectId), status: 'running', _id: { $ne: oid(deploymentId) } },
        { $set: { status: 'superseded' } }
      );
      await deploymentsCol().updateOne(
        { _id: oid(deploymentId) },
        { $set: { status: 'running', imageTag: result.imageTag, port: result.port, containerPort: result.containerPort } }
      );
      await projectsCol().updateOne(
        { _id: oid(projectId) },
        { $set: { status: 'running', updatedAt: new Date() } }
      );
    } else if (job.name === 'rollback') {
      await rollbackDeployment(job.data, log);
      clearInterval(timer);

      await deploymentsCol().updateMany(
        { projectId: oid(projectId), status: 'running' },
        { $set: { status: 'superseded' } }
      );
      await deploymentsCol().updateOne(
        { _id: oid(deploymentId) },
        { $set: { status: 'running' } }
      );
    }

    // Terminal event is sent LAST, after every log line and DB update
    publishLog(deploymentId, 'Deployment complete ✓', 'done');
  } catch (err) {
    clearInterval(timer);
    await flush();

    if (isDeploy) {
      await deploymentsCol().updateOne(
        { _id: oid(deploymentId) },
        { $set: { status: 'failed', errorMessage: scrub(err.message) } }
      );
      await projectsCol().updateOne(
        { _id: oid(projectId) },
        { $set: { status: 'failed' } }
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
  worker.on('failed', (job, err) =>
    console.error(`Job ${job?.id} failed: ${redact(err.message)}`)
  );

  console.log('Worker started — waiting for deploy jobs...');
};

start().catch((e) => {
  console.error('Worker startup failed:', e.message);
  process.exit(1);
});
