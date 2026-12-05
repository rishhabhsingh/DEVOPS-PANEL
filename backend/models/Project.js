const mongoose = require('mongoose');

const projectSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: String,
  repoName: { type: String, required: true },
  repoFullName: { type: String, required: true },
  branch: { type: String, default: 'main' },

  // Build & run settings (editable, like Vercel's project settings)
  rootDir: { type: String, default: '' },
  preset: { type: String, default: 'node' },
  installCommand: { type: String, default: '' },
  buildCommand: { type: String, default: '' },
  startCommand: { type: String, default: '' },
  outputDir: { type: String, default: '' },
  containerPort: { type: Number, default: 3000 },
  nodeVersion: { type: String, default: '20' },

  subdomain: { type: String, unique: true },
  port: Number,
  envVars: [{ key: String, value: String }],
  status: {
    type: String,
    enum: ['idle', 'deploying', 'running', 'failed', 'stopped'],
    default: 'idle'
  },

    // Zero-downtime deploys: two host ports (blue and green). The proxy sends traffic to the active one.
  altPort: Number,
  activeSlot: { type: String, enum: ['a', 'b'], default: 'a' },

  autoDeploy: { type: Boolean, default: false },
  webhookId: Number,
  customDomains: [{ host: { type: String, lowercase: true, trim: true }, _id: false }],
  
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Project', projectSchema);