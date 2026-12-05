const IORedis = require('ioredis');
const Deployment = require('../models/Deployment');
const { deployQueue, decrypt, decryptEnvVars } = require('./queue');
const { ensureAltPort } = require('./ports');

const REDIS = { host: '127.0.0.1', port: 6379 };

// Forward a deployment's Redis log channel to every browser watching it over Socket.io
const subscribeLogs = async (io, deploymentId) => {
  const subscriber = new IORedis(REDIS);
  subscriber.on('error', (e) => console.error('Redis subscriber error:', e.message));
  subscriber.on('message', (_channel, message) => {
    try {
      const data = JSON.parse(message);
      io.to(`deployment:${deploymentId}`).emit('log', data);
      if (data.type === 'done' || data.type === 'error') subscriber.quit().catch(() => {});
    } catch (e) {
      console.error('Log parse error:', e.message);
    }
  });
  await subscriber.subscribe(`logs:${deploymentId}`); // subscribed before the job is queued
  const timer = setTimeout(() => subscriber.quit().catch(() => {}), 30 * 60 * 1000);
  subscriber.on('end', () => clearTimeout(timer));
  return subscriber;
};

const startDeployment = async ({ project, user, io, trigger = 'manual', commit = {} }) => {
  await ensureAltPort(project);

  // Highest version + 1 (not a count), so deleting a version never produces duplicate numbers
  const last = await Deployment.findOne({ projectId: project._id }).sort({ version: -1 }).select('version');
  const deployment = await Deployment.create({
    projectId: project._id,
    userId: user._id,
    version: (last?.version || 0) + 1,
    status: 'queued',
    trigger,
    commitHash: commit.hash,
    commitMessage: commit.message
  });
  const deploymentId = deployment._id.toString();

  project.status = 'deploying';
  await project.save();

  const subscriber = await subscribeLogs(io, deploymentId);
  try {
    await deployQueue.add('deploy', {
      deploymentId,
      projectId: project._id.toString(),
      repoFullName: project.repoFullName,
      branch: project.branch,
      githubToken: decrypt(user.githubAccessToken),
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
  } catch (err) {
    subscriber.quit().catch(() => {});
    deployment.status = 'failed';
    deployment.errorMessage = err.message;
    await deployment.save();
    throw err;
  }
  return deployment;
};

module.exports = { startDeployment, subscribeLogs };