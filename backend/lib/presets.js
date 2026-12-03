const PRESETS = {
  node: { label: 'Node.js server', installCommand: 'npm install', buildCommand: '', startCommand: 'npm start', outputDir: '', containerPort: 3000 },
  next: { label: 'Next.js', installCommand: 'npm install', buildCommand: 'npm run build', startCommand: 'npm start', outputDir: '', containerPort: 3000 },
  spa: { label: 'Vite / React (static build)', installCommand: 'npm install', buildCommand: 'npm run build', startCommand: '', outputDir: 'dist', containerPort: 80 },
  static: { label: 'Static HTML', installCommand: '', buildCommand: '', startCommand: '', outputDir: '', containerPort: 80 },
  python: { label: 'Python', installCommand: 'pip install -r requirements.txt', buildCommand: '', startCommand: 'python app.py', outputDir: '', containerPort: 3000 },
  dockerfile: { label: "Dockerfile (use the repo's own)", installCommand: '', buildCommand: '', startCommand: '', outputDir: '', containerPort: 3000 }
};

const SERVER_LIBS = ['express', 'fastify', 'koa', '@hapi/hapi', '@nestjs/core', 'restify'];

const detectPreset = ({ files, pkg }) => {
  if (files.includes('Dockerfile')) return 'dockerfile';
  if (pkg) {
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    if (deps.next) return 'next';
    if (SERVER_LIBS.some(l => deps[l])) return 'node';
    if (deps.vite || deps['react-scripts']) return 'spa';
    return 'node';
  }
  if (files.includes('requirements.txt')) return 'python';
  if (files.includes('index.html')) return 'static';
  return 'node';
};

module.exports = { PRESETS, detectPreset };