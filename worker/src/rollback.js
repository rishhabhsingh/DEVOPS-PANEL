const Docker = require('dockerode');

const docker = process.platform === 'win32'
  ? new Docker({ socketPath: '//./pipe/docker_engine' })
  : new Docker({ socketPath: '/var/run/docker.sock' });

const rollbackDeployment = async (data, log) => {
  const { projectId, imageTag, port, envVars } = data;

  log(`Rolling back to image: ${imageTag}`);

  try {
    try {
      const current = docker.getContainer(`project-${projectId}`);
      await current.stop();
      await current.remove();
      log('Current container stopped');
    } catch (err) {
      if (err.statusCode !== 404) {
        log(`Warning: ${err.message}`);
      }
    }

    const env = (envVars || []).map(({ key, value }) => `${key}=${value}`);
    if (!env.some(e => e.startsWith('PORT='))) env.push('PORT=3000');
    const container = await docker.createContainer({
      Image: imageTag,
      name: `project-${projectId}`,
      Env: env,
      ExposedPorts: { '3000/tcp': {} },
      HostConfig: {
        PortBindings: {
          '3000/tcp': [{ HostPort: String(port) }]
        },
        Memory: 512 * 1024 * 1024,
        NanoCpus: 500000000,
      }
    });

    await container.start();
    log(`Rollback complete — running on port ${port}`);

    return { success: true };

  } catch (err) {
    log(`Rollback failed: ${err.message}`, 'error');
    throw err;
  }
};

module.exports = { rollbackDeployment };
