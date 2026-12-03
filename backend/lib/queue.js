const { Queue } = require('bullmq');
const CryptoJS = require('crypto-js');

const deployQueue = new Queue('deployments', { connection: { host: '127.0.0.1', port: 6379 } });

const decrypt = (c) => CryptoJS.AES.decrypt(c, process.env.ENCRYPTION_KEY).toString(CryptoJS.enc.Utf8);
const decryptEnvVars = (envVars = []) => envVars.map(ev => ({ key: ev.key, value: decrypt(ev.value) }));

module.exports = { deployQueue, decryptEnvVars };