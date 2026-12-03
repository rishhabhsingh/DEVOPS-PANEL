const http = require('http');
const httpProxy = require('http-proxy');
const Project = require('./models/Project');

const proxy = httpProxy.createProxyServer({});

// Every project shares one address over the tunnel, so mark responses as depending on the
// project cookie. Without this, the browser reuses one project's page for all of them.
proxy.on('proxyRes', (proxyRes) => {
  const vary = proxyRes.headers['vary'];
  if (!vary) proxyRes.headers['vary'] = 'Cookie';
  else if (vary.trim() !== '*' && !/\bcookie\b/i.test(vary)) proxyRes.headers['vary'] = `${vary}, Cookie`;
  if (!proxyRes.headers['cache-control']) proxyRes.headers['cache-control'] = 'no-cache';
});

proxy.on('error', (err, req, res) => {
  if (res && res.writeHead) {
    res.writeHead(502, { 'Content-Type': 'text/html' });
    res.end('<h2>App not reachable</h2><p>The container may be stopped or still starting.</p>');
  }
});

// Cache subdomain -> port for 10s so we don't hit MongoDB on every request
const cache = new Map();
const getPort = async (subdomain) => {
  if (!subdomain) return null;
  const hit = cache.get(subdomain);
  if (hit && hit.expires > Date.now()) return hit.port;
  const project = await Project.findOne({ subdomain });
  if (!project) return null;
  cache.set(subdomain, { port: project.port, expires: Date.now() + 10000 });
  return project.port;
};

const fromCookie = (req) => {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)dp_project=([a-z0-9-]+)/);
  return m ? m[1] : null;
};

// Which project is this request for?
//  1) myapp-123.localhost:8080  -> the subdomain
//  2) phone or tunnel           -> the cookie set by /_p/<project>
const projectOf = (req) => {
  const host = (req.headers.host || '').split(':')[0];
  if (host.endsWith('.localhost')) return host.split('.')[0];
  return fromCookie(req);
};

const startProxy = (port = 8080) => {
  const server = http.createServer(async (req, res) => {
    try {
      // Entry link: /_p/<project> remembers the project, then redirects to the app
      const entry = req.url.match(/^\/_p\/([a-z0-9-]+)(\/.*)?$/);
      if (entry) {
        res.writeHead(302, {
  'Set-Cookie': `dp_project=${entry[1]}; Path=/; HttpOnly; SameSite=Lax`,
  'Cache-Control': 'no-store',
  Location: entry[2] || '/'
});
        return res.end();
      }

      const target = await getPort(projectOf(req));
      if (!target) {
        res.writeHead(404, { 'Content-Type': 'text/html' });
        return res.end('<h2>No project selected</h2><p>Open the full link from your DevOps Panel dashboard. It ends with /_p/your-project.</p>');
      }
      proxy.web(req, res, { target: `http://127.0.0.1:${target}` });
    } catch (e) {
      res.writeHead(500);
      res.end('Proxy error');
    }
  });

  server.on('upgrade', async (req, socket, head) => {
    const target = await getPort(projectOf(req));
    if (target) proxy.ws(req, socket, head, { target: `ws://127.0.0.1:${target}` });
    else socket.destroy();
  });

  server.listen(port, () => console.log(`Reverse proxy on port ${port}`));
};

module.exports = { startProxy };