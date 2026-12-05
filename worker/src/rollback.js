const { docker, startOnInactiveSlot } = require('./deploy');

const rollbackDeployment = async (data, log) => {
  const { projectId, imageTag, containerPort = 3000, envVars = [], slotState } = data;
  log(`Rolling back to image: ${imageTag}`);

  try {
    await docker.getImage(imageTag).inspect();
  } catch {
    throw new Error("That version's image has been removed, so it cannot be restored. Redeploy instead.");
  }

  // The current version keeps serving until this one answers
  const started = await startOnInactiveSlot({ projectId, slotState, imageTag, containerPort, envVars }, log);
  log(`Rollback complete — running on port ${started.port}`);
  return { success: true, slot: started.slot, port: started.port };
};

module.exports = { rollbackDeployment };