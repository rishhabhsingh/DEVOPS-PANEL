const liveUrlFor = (subdomain) => {
  const baseDomain = (process.env.BASE_DOMAIN || '').trim();
  if (baseDomain) return `https://${subdomain}.${baseDomain}`;
  const base = process.env.PUBLIC_BASE_URL;
  return base
    ? `${base.replace(/\/$/, '')}/_p/${subdomain}`
    : `http://${subdomain}.localhost:8080`;
};

module.exports = { liveUrlFor };