const { docker, runContainer, verifyHealthy } = require('./deploy');

const rollbackDeployment = async (data, log) => {
  const { projectId, imageTag, port, containerPort = 3000, envVars = [] } = data;
  log(`Rolling back to image: ${imageTag}`);

  const current = docker.getContainer(`project-${projectId}`);
  await current.stop().catch(() => {});
  await current.remove({ force: true }).catch(() => {});
  log('Current container stopped');

  const container = await runContainer(imageTag, projectId, port, containerPort, envVars);
  await verifyHealthy(container, port, containerPort, log);
  log(`Rollback complete — running on port ${port}`);
  return { success: true };
};

module.exports = { rollbackDeployment };