const liveUrlFor = (subdomain) => {
  const base = process.env.PUBLIC_BASE_URL;
  return base
    ? `${base.replace(/\/$/, '')}/_p/${subdomain}`
    : `http://${subdomain}.localhost:8080`;
};

module.exports = { liveUrlFor };