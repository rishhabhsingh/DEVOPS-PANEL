const axios = require('axios');
const { decrypt } = require('./queue');

const api = (user) => axios.create({
  baseURL: 'https://api.github.com',
  headers: { Authorization: `Bearer ${decrypt(user.githubAccessToken)}`, Accept: 'application/vnd.github+json' },
  timeout: 15000
});

const webhookUrl = () => {
  const base = process.env.PUBLIC_BASE_URL;
  return base ? `${base.replace(/\/$/, '')}/_hooks/github` : null;
};

const hookConfig = (url) => ({
  url, content_type: 'json', secret: process.env.GITHUB_WEBHOOK_SECRET, insecure_ssl: '0'
});

// Reuse our webhook if the repo already has one for this URL, otherwise create it
const ensureHook = async (user, repoFullName, url) => {
  const gh = api(user);
  const { data: hooks } = await gh.get(`/repos/${repoFullName}/hooks`, { params: { per_page: 100 } });
  const existing = hooks.find(h => h.config?.url === url);
  if (existing) {
    // Re-apply the current secret in case it changed
    await gh.patch(`/repos/${repoFullName}/hooks/${existing.id}`, {
      active: true, events: ['push'], config: hookConfig(url)
    });
    return existing.id;
  }
  const { data } = await gh.post(`/repos/${repoFullName}/hooks`, {
    name: 'web', active: true, events: ['push'], config: hookConfig(url)
  });
  return data.id;
};

const removeHook = async (user, repoFullName, hookId) => {
  try {
    await api(user).delete(`/repos/${repoFullName}/hooks/${hookId}`);
  } catch (err) {
    if (err.response?.status !== 404) throw err;
  }
};

module.exports = { ensureHook, removeHook, webhookUrl };