const Docker = require('dockerode');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const tar = require('tar-fs');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

const docker = process.platform === 'win32'
  ? new Docker({ socketPath: '//./pipe/docker_engine' })
  : new Docker({ socketPath: '/var/run/docker.sock' });

const CLONE_BASE = path.join(os.tmpdir(), 'devops-builds');
const GENERATED = 'Dockerfile.devops-panel';
// Only these env vars are baked into the build. They are public by design (shipped in the browser bundle)
const PUBLIC_PREFIXES = ['VITE_', 'REACT_APP_', 'NEXT_PUBLIC_'];
const DEFAULTS = {
  rootDir: '', preset: 'node', installCommand: '', buildCommand: '',
  startCommand: '', outputDir: '', containerPort: 3000, nodeVersion: '20'
};
// How long the old version keeps running after traffic has switched to the new one
const DRAIN_MS = Math.max(0, Number(process.env.DRAIN_SECONDS ?? 10)) * 1000;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const safeRel = (p = '') => String(p).replace(/\\/g, '/').split('/').filter(s => s && s !== '.' && s !== '..').join('/');

const resolveInside = (base, rel) => {
  const root = path.resolve(base);
  const target = path.resolve(root, safeRel(rel));
  if (target !== root && !target.startsWith(root + path.sep)) throw new Error('Invalid root directory');
  return target;
};

// ───────── blue/green slots ─────────
const otherSlot = (slot) => (slot === 'a' ? 'b' : 'a');
const slotInfo = (projectId, slotState, slot) =>
  slot === 'b'
    ? { name: `project-${projectId}-b`, port: slotState.altPort }
    : { name: `project-${projectId}`, port: slotState.port };

const removeContainer = (name) =>
  docker.getContainer(name).remove({ force: true }).catch((err) => {
    if (err.statusCode !== 404) throw err;
  });

// ───────── Dockerfile generation ─────────
const nginxConf = (port, spa) => `server {
  listen ${port};
  root /usr/share/nginx/html;
  index index.html;
  location / { try_files $uri $uri/ ${spa ? '/index.html' : '=404'}; }
}
`;

const generateDockerfile = (s, buildArgs) => {
  const argLines = Object.keys(buildArgs).map(k => `ARG ${k}\nENV ${k}=$${k}`).join('\n');
  const node = `node:${s.nodeVersion}-alpine`;
  const install = s.installCommand || 'npm install';
  const port = s.containerPort;
  const extra = {};
  let lines;

  switch (s.preset) {
    case 'node':
    case 'next':
      lines = [
        `FROM ${node}`, 'WORKDIR /app',
        'COPY package*.json ./', `RUN ${install}`,
        'COPY . .', argLines,
        s.buildCommand && `RUN ${s.buildCommand}`,
        s.preset === 'next' && 'ENV HOSTNAME=0.0.0.0',
        `ENV PORT=${port}`, `EXPOSE ${port}`,
        `CMD ["sh", "-c", ${JSON.stringify(s.startCommand || 'npm start')}]`
      ];
      break;
    case 'spa':
      extra['.devops-nginx.conf'] = nginxConf(port, true);
      lines = [
        `FROM ${node} AS build`, 'WORKDIR /app',
        'COPY package*.json ./', `RUN ${install}`,
        'COPY . .', argLines, `RUN ${s.buildCommand || 'npm run build'}`,
        'FROM nginx:alpine',
        `COPY --from=build /app/${safeRel(s.outputDir) || 'dist'} /usr/share/nginx/html`,
        'COPY .devops-nginx.conf /etc/nginx/conf.d/default.conf',
        `EXPOSE ${port}`
      ];
      break;
    case 'static':
      extra['.devops-nginx.conf'] = nginxConf(port, false);
      lines = [
        'FROM nginx:alpine', 'COPY . /usr/share/nginx/html',
        `RUN rm -f /usr/share/nginx/html/${GENERATED} /usr/share/nginx/html/.devops-nginx.conf`,
        'COPY .devops-nginx.conf /etc/nginx/conf.d/default.conf',
        `EXPOSE ${port}`
      ];
      break;
    case 'python':
      lines = [
        'FROM python:3.11-slim', 'WORKDIR /app', 'COPY . .',
        `RUN ${s.installCommand || 'pip install -r requirements.txt'}`,
        `ENV PORT=${port}`, `EXPOSE ${port}`,
        `CMD ["sh", "-c", ${JSON.stringify(s.startCommand || 'python app.py')}]`
      ];
      break;
    default:
      throw new Error(`Unknown preset "${s.preset}"`);
  }
  return { dockerfile: lines.filter(Boolean).join('\n') + '\n', extra };
};

// ───────── deploy ─────────
// data.slotState = { activeSlot, port, altPort } is read from the database by the worker when the job starts.
// `meta` is filled in with commit info so the worker can save it even if the deploy fails.
const deployProject = async (data, log, meta = {}) => {
  const { deploymentId, projectId, repoFullName, branch, githubToken, envVars = [], slotState } = data;
  const s = { ...DEFAULTS, ...(data.settings || {}) };
  const buildDir = path.join(CLONE_BASE, deploymentId);
  const imageTag = `devops-panel-${projectId}:${deploymentId}`;
  let imageBuilt = false;

  try {
    log('Cloning repository...');
    if (fs.existsSync(buildDir)) fs.rmSync(buildDir, { recursive: true, force: true });
    fs.mkdirSync(buildDir, { recursive: true });

    const cloneUrl = `https://${githubToken}@github.com/${repoFullName}.git`;
    const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
    delete gitEnv.GIT_ASKPASS;
    delete gitEnv.SSH_ASKPASS;
    await execFileAsync(
      'git',
      ['-c', 'credential.helper=', 'clone', '--depth', '1', '--branch', branch, cloneUrl, buildDir],
      { env: gitEnv, timeout: 120000 }
    );
    log(`Cloned ${repoFullName} (${branch})`);

    try {
      const head = await execFileAsync('git', ['-C', buildDir, 'log', '-1', '--pretty=%H%n%s']);
      const [hash, ...msg] = head.stdout.trim().split('\n');
      meta.commitHash = hash;
      meta.commitMessage = msg.join(' ').slice(0, 200);
      log(`Commit ${hash.slice(0, 7)}: ${meta.commitMessage}`);
    } catch { /* commit info is optional */ }

    const contextDir = resolveInside(buildDir, s.rootDir);
    if (!fs.existsSync(contextDir) || !fs.statSync(contextDir).isDirectory()) {
      throw new Error(`Root directory "${s.rootDir}" was not found in the repository`);
    }
    const files = fs.readdirSync(contextDir);
    log(`Root directory: ./${safeRel(s.rootDir)}`);

    if (['node', 'next', 'spa'].includes(s.preset) && !files.includes('package.json') && files.includes('Dockerfile')) {
      log('No package.json here, but the repository has a Dockerfile, so I am using it instead');
      s.preset = 'dockerfile';
    }
    log(`Preset: ${s.preset}`);

    if (['node', 'next', 'spa'].includes(s.preset) && !files.includes('package.json')) {
      throw new Error(
        `No package.json found in ./${safeRel(s.rootDir)}. Set the Root Directory to the folder that contains your app (for example "backend"), or choose another preset.`
      );
    }

    const buildArgs = {};
    for (const { key, value } of envVars) {
      if (PUBLIC_PREFIXES.some(p => key.startsWith(p))) buildArgs[key] = value;
    }

    let dockerfileName = 'Dockerfile';
    if (s.preset === 'dockerfile') {
      if (!files.includes('Dockerfile')) {
        throw new Error('Preset is "Dockerfile" but there is no Dockerfile in the root directory');
      }
      log('Using the Dockerfile from your repository');
    } else {
      const { dockerfile, extra } = generateDockerfile(s, buildArgs);
      dockerfileName = GENERATED;
      fs.writeFileSync(path.join(contextDir, dockerfileName), dockerfile);
      for (const [name, content] of Object.entries(extra)) {
        fs.writeFileSync(path.join(contextDir, name), content);
      }
      log('Generated a Dockerfile for this preset');
      if (s.installCommand) log(`Install command: ${s.installCommand}`);
      if (s.buildCommand) log(`Build command: ${s.buildCommand}`);
      if (s.startCommand) log(`Start command: ${s.startCommand}`);
    }

    log(`Building Docker image: ${imageTag}`);
    await buildImage(contextDir, imageTag, dockerfileName, buildArgs, log);
    imageBuilt = true;
    log('Image built successfully');

    // The current version keeps serving while the new one starts on the idle slot
    const started = await startOnInactiveSlot(
      { projectId, slotState, imageTag, containerPort: s.containerPort, envVars }, log
    );

    return { success: true, imageTag, port: started.port, containerPort: s.containerPort, slot: started.slot };
  } catch (err) {
    log(`Deployment failed: ${err.message}`);
    if (imageBuilt) docker.getImage(imageTag).remove().catch(() => {}); // a failed version is never rolled back to
    throw err;
  } finally {
    try {
      fs.rmSync(buildDir, { recursive: true, force: true });
      log('Build directory cleaned up');
    } catch (e) { /* ignore */ }
  }
};

// Start imageTag on the slot that is NOT serving traffic. Resolves only once the app answers HTTP.
// On failure the new container is removed and the old version has been untouched the whole time.
const startOnInactiveSlot = async ({ projectId, slotState, imageTag, containerPort, envVars }, log) => {
  const target = otherSlot(slotState.activeSlot);
  const t = slotInfo(projectId, slotState, target);

  await removeContainer(t.name); // leftovers from an earlier failed attempt
  log(`Starting the new version on port ${t.port} (the current version keeps serving)...`);
  const container = await runContainer(imageTag, t.name, t.port, containerPort, envVars);
  await verifyHealthy(container, t.port, containerPort, log);
  return { slot: target, port: t.port };
};

// After traffic has switched, give in-flight requests time to finish, then remove the old container
const retireSlot = async ({ projectId, slotState, slot }, log) => {
  const { name } = slotInfo(projectId, slotState, slot);
  try {
    const exists = await docker.getContainer(name).inspect().then(() => true).catch(() => false);
    if (!exists) return;
    if (DRAIN_MS > 0) {
      log(`Letting in-flight requests finish (${DRAIN_MS / 1000}s)...`);
      await sleep(DRAIN_MS);
    }
    await removeContainer(name);
    log('Previous version stopped');
  } catch (err) {
    log(`Warning: could not stop the previous version: ${err.message}`);
  }
};

// Docker needs Unix permissions; Windows has none. Without this, directories end up non-searchable
// inside the image, and a non-root user (USER node) cannot open them.
const looksExecutable = (abs) => {
  try {
    const fd = fs.openSync(abs, 'r');
    const b = Buffer.alloc(2);
    fs.readSync(fd, b, 0, 2, 0);
    fs.closeSync(fd);
    return b.toString() === '#!';
  } catch {
    return false;
  }
};

const buildImage = (contextDir, imageTag, dockerfile, buildArgs, log) =>
  new Promise((resolve, reject) => {
    const opts = { t: imageTag, dockerfile };
    if (Object.keys(buildArgs).length) opts.buildargs = JSON.stringify(buildArgs);

    const context = tar.pack(contextDir, {
      entries: getAllFiles(contextDir),
      map: (header) => {
        if (header.type === 'directory') {
          header.mode = 0o755;
        } else if (header.type === 'file') {
          header.mode = looksExecutable(path.join(contextDir, header.name)) ? 0o755 : 0o644;
        }
        return header;
      }
    });

    docker.buildImage(context, opts, (err, stream) => {
      if (err) return reject(err);
      docker.modem.followProgress(
        stream,
        (err2, output) => (err2 ? reject(err2) : resolve(output)),
        (event) => {
          if (event.stream) {
            const line = event.stream.trim();
            if (line) log(line);
          }
          if (event.error) reject(new Error(event.error));
        }
      );
    });
  });

const runContainer = async (imageTag, name, hostPort, containerPort, envVars) => {
  const env = envVars.map(({ key, value }) => `${key}=${value}`);
  if (!env.some(e => e.startsWith('PORT='))) env.push(`PORT=${containerPort}`);
  const portKey = `${containerPort}/tcp`;

  const container = await docker.createContainer({
    Image: imageTag,
    name,
    Env: env,
    ExposedPorts: { [portKey]: {} },
    HostConfig: {
      // Bound to localhost only: apps are reachable through the proxy, not directly from the network
      PortBindings: { [portKey]: [{ HostIp: '127.0.0.1', HostPort: String(hostPort) }] },
      RestartPolicy: { Name: 'unless-stopped' },
      Memory: 512 * 1024 * 1024,
      NanoCpus: 500000000
    }
  });
  await container.start();
  return container;
};

// Docker prefixes every log chunk with an 8-byte header; strip it
const demux = (buf) => {
  let out = '';
  let i = 0;
  while (i + 8 <= buf.length) {
    const size = buf.readUInt32BE(i + 4);
    out += buf.slice(i + 8, i + 8 + size).toString('utf8');
    i += 8 + size;
  }
  return out;
};

const waitForHttp = (port, timeoutMs, isAlive) =>
  new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
    const attempt = () => {
      if (settled) return;
      let handled = false;
      const retry = async () => {
        if (handled) return;
        handled = true;
        if (Date.now() - started > timeoutMs || !(await isAlive())) return finish(false);
        setTimeout(attempt, 1000);
      };
      const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 2000 }, (res) => {
        res.resume();
        handled = true;
        finish(true);
      });
      req.on('timeout', () => req.destroy());
      req.on('error', retry);
    };
    attempt();
  });

// Readiness check: the deploy only counts as successful once the app answers over HTTP
const verifyHealthy = async (container, hostPort, containerPort, log) => {
  log('Waiting for the app to respond...');
  const isAlive = async () => {
    try {
      const info = await container.inspect();
      return info.State.Running && info.RestartCount === 0;
    } catch { return false; }
  };

  if (await waitForHttp(hostPort, 45000, isAlive)) {
    log('App is responding ✓');
    return;
  }

  const alive = await isAlive();
  try {
    const tail = demux(await container.logs({ stdout: true, stderr: true, tail: 40 }));
    log('--- last output from your app ---');
    tail.split(/\r?\n/).filter(Boolean).forEach(l => log(l));
  } catch { /* no logs available */ }
  await container.remove({ force: true }).catch(() => {});

  throw new Error(alive
    ? `Your app started but did not answer on port ${containerPort} within 45s. Check that it listens on 0.0.0.0 and that the Port setting matches the port your app uses.`
    : 'Your app crashed right after starting. See the output above (a missing environment variable or database connection is the usual cause).');
};

const getAllFiles = (dir) =>
  fs.readdirSync(dir).filter(item => item !== 'node_modules' && item !== '.git');

module.exports = { deployProject, startOnInactiveSlot, retireSlot, otherSlot, docker };