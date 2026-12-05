const http = require('http');
const httpProxy = require('http-proxy');
const Project = require('./models/Project');
const { activePort } = require('./lib/slots');

const proxy = httpProxy.createProxyServer({});

proxy.on('error', (err, req, res) => {
  if (res && res.writeHead) {
    res.writeHead(502, { 'Content-Type': 'text/html' });
    res.end('<h2>App not reachable</h2><p>The container may be stopped or still starting.</p>');
  }
});

// Projects can share one address, so mark responses as depending on the project cookie.
proxy.on('proxyRes', (proxyRes) => {
  const vary = proxyRes.headers['vary'];
  if (!vary) proxyRes.headers['vary'] = 'Cookie';
  else if (vary.trim() !== '*' && !/\bcookie\b/i.test(vary)) proxyRes.headers['vary'] = `${vary}, Cookie`;
  if (!proxyRes.headers['cache-control']) proxyRes.headers['cache-control'] = 'no-cache';
});

// key -> port, cached for 2 seconds. During a deploy the old container stays alive after the
// switch, so a request routed by a slightly stale entry still gets an answer.
const cache = new Map();
const CACHE_MS = 2000;

const portFor = async (key, find) => {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.port;
  const project = await find();
  const port = project ? activePort(project) : null;
  if (cache.size > 500) cache.clear(); // the Host header is attacker-controlled; keep memory bounded
  cache.set(key, { port, expires: Date.now() + CACHE_MS });
  return port;
};

const bySubdomain = (sub) => portFor(`sub:${sub}`, () => Project.findOne({ subdomain: sub }));
const byDomain = (host) => portFor(`dom:${host}`, () => Project.findOne({ 'customDomains.host': host }));

const hostOf = (req) => (req.headers.host || '').split(':')[0].toLowerCase();
const fromCookie = (req) => {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)dp_project=([a-z0-9-]+)/);
  return m ? m[1] : null;
};

// Which port serves this request?
//  1) <project>.BASE_DOMAIN    (when you own a wildcard domain)
//  2) <project>.localhost      (local testing)
//  3) a custom domain added to a project
//  4) the cookie set by /_p/<project> (one shared tunnel address)
const resolvePort = async (req) => {
  const host = hostOf(req);
  const base = (process.env.BASE_DOMAIN || '').toLowerCase();
  let port = null;

  if (base && host.endsWith(`.${base}`)) {
    const sub = host.slice(0, -(base.length + 1));
    if (/^[a-z0-9-]+$/.test(sub)) port = await bySubdomain(sub);
    if (port) return port;
  }
  if (host.endsWith('.localhost')) {
    port = await bySubdomain(host.split('.')[0]);
    if (port) return port;
  }
  port = await byDomain(host);
  if (port) return port;

  const cookieSub = fromCookie(req);
  return cookieSub ? bySubdomain(cookieSub) : null;
};

const startProxy = (port = 8080) => {
  const server = http.createServer(async (req, res) => {
    try {
      // GitHub webhooks: the only thing from the public address that reaches the API
      if (req.method === 'POST' && req.url.split('?')[0] === '/_hooks/github') {
        req.url = '/webhooks/github';
        return proxy.web(req, res, { target: `http://127.0.0.1:${process.env.PORT || 4000}` });
      }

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

      const target = await resolvePort(req);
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
    try {
      const target = await resolvePort(req);
      if (target) proxy.ws(req, socket, head, { target: `ws://127.0.0.1:${target}` });
      else socket.destroy();
    } catch {
      socket.destroy();
    }
  });

  server.listen(port, () => console.log(`Reverse proxy on port ${port}`));
};

module.exports = { startProxy };