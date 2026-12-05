const { Queue } = require('bullmq');
const CryptoJS = require('crypto-js');

// Finished jobs are removed: their payload holds a decrypted GitHub token and env vars, which should
// not sit in Redis afterwards. Failed jobs are kept for an hour for debugging.
const deployQueue = new Queue('deployments', {
  connection: { host: '127.0.0.1', port: 6379 },
  defaultJobOptions: { removeOnComplete: true, removeOnFail: { age: 3600 } }
});

const decrypt = (c) => CryptoJS.AES.decrypt(c, process.env.ENCRYPTION_KEY).toString(CryptoJS.enc.Utf8);
const decryptEnvVars = (envVars = []) => envVars.map(ev => ({ key: ev.key, value: decrypt(ev.value) }));

module.exports = { deployQueue, decrypt, decryptEnvVars };