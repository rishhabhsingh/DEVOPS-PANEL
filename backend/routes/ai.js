const express = require('express');
const router = express.Router();
const Groq = require('groq-sdk');
const Deployment = require('../models/Deployment');
const { requireAuth } = require('./repos');
require('dotenv').config();

const ANSI_PATTERN = /\u001b\[[0-9;]*[A-Za-z]/g;

// Models we'd like to use first, if Groq still offers them
const PREFERRED = [
  process.env.GROQ_MODEL,
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'qwen/qwen3-32b'
].filter(Boolean);

// Skip models that can't do text chat (speech, TTS, safety classifiers, agent systems)
const NOT_CHAT = /whisper|orpheus|tts|guard|compound|embed/i;

const pickModels = async (groq) => {
  const list = await groq.models.list();
  const available = list.data.map(m => m.id).filter(id => !NOT_CHAT.test(id));
  const preferred = PREFERRED.filter(id => available.includes(id));
  const rest = available.filter(id => !preferred.includes(id));
  return [...preferred, ...rest].slice(0, 4);
};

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
    const models = await pickModels(groq);
    console.log('Groq models to try:', models.join(', '));

    let lastError = null;
    for (const model of models) {
      try {
        const completion = await groq.chat.completions.create({
          messages: [{ role: 'user', content: prompt }],
          model,
          max_tokens: 1500, // reasoning models spend tokens thinking, so leave headroom
          temperature: 0.3
        });
        const explanation = completion.choices[0]?.message?.content;
        if (!explanation) throw new Error('Empty response');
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