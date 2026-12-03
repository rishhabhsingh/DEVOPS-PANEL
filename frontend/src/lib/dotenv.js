export const parseDotenv = (text) =>
  text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(l => {
    const i = l.indexOf('=');
    if (i < 1) return null;
    return {
      key: l.slice(0, i).replace(/^export\s+/, '').trim(),
      value: l.slice(i + 1).trim().replace(/^(['"])(.*)\1$/, '$2')
    };
  }).filter(Boolean);