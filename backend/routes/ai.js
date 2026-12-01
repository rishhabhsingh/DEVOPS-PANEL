const express = require('express');
const router = express.Router();
const Groq = require('groq-sdk');
const Deployment = require('../models/Deployment');
const { requireAuth } = require('./repos');
require('dotenv').config();

const MODELS = [
  process.env.GROQ_MODEL,
  'llama-3.1-8b-instant',
  'llama-3.3-70b-versatile'
].filter(Boolean);

const ANSI_PATTERN = /\u001b\[[0-9;]*[A-Za-z]/g;

router.post('/analyze/:deploymentId', requireAuth, async (req, res) => {
  try {
    if (!process.env.GROQ_API_KEY) {
      return res.status(500).json({
        error: 'GROQ_API_KEY is missing in backend/.env (restart backend after adding it)'
      });
    }

    const deployment = await Deployment.findOne({
      _id: req.params.deploymentId,
      userId: req.user._id
    });
    if (!deployment) {
      return res.status(404).json({ error: 'Deployment not found' });
    }

    // Prefer logs sent by the browser, fall back to logs saved in MongoDB
    const fromBody = (req.body.logs || []).map(l => l.message);
    const lines = (fromBody.length ? fromBody : deployment.logs || [])
      .filter(Boolean)
      .map(l => String(l).replace(ANSI_PATTERN, ''))
      .slice(-150);

    if (lines.length === 0) {
      return res.status(400).json({ error: 'No logs to analyze' });
    }

    const prompt = `You are a DevOps expert helping a developer understand why their deployment failed.

Here are the build logs from a failed deployment:

\`\`\`
${lines.join('\n')}
\`\`\`

Explain, concisely and in plain English:
1. What went wrong
2. Why it happened
3. How to fix it (specific steps)`;

    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
    let lastError = null;

    for (const model of MODELS) {
      try {
        const completion = await groq.chat.completions.create({
          messages: [{ role: 'user', content: prompt }],
          model,
          max_tokens: 500,
          temperature: 0.3
        });
        const explanation = completion.choices[0]?.message?.content;
        console.log(`AI analysis OK with model: ${model}`);
        return res.json({ explanation, model });
      } catch (err) {
        lastError = err;
        console.error(`Groq model "${model}" failed:`, err.message);
      }
    }

    res.status(500).json({ error: `All Groq models failed: ${lastError?.message}` });
  } catch (err) {
    console.error('AI analysis error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;