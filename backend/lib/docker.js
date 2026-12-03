const Docker = require('dockerode');

const docker = process.platform === 'win32'
  ? new Docker({ socketPath: '//./pipe/docker_engine' })
  : new Docker({ socketPath: '/var/run/docker.sock' });

// One call returns the state of every project container: { "project-<id>": "running" | "exited" | ... }
const containerStates = async () => {
  try {
    const list = await docker.listContainers({ all: true, filters: { name: ['project-'] } });
    const map = {};
    for (const c of list) {
      for (const n of c.Names) map[n.replace(/^\//, '')] = c.State;
    }
    return map;
  } catch (err) {
    console.error('Docker state check failed:', err.message);
    return null; // Docker unreachable
  }
};

module.exports = { docker, containerStates };