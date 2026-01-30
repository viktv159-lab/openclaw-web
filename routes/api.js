const express = require('express');
const { v4: uuidv4 } = require('uuid');
const storage = require('../lib/storage');
const { streamChat, chat } = require('../lib/ai');

const router = express.Router();

// Rate limiting (simple in-memory)
const rateLimits = new Map();
const RATE_LIMIT = 30; // requests per minute
const RATE_WINDOW = 60000; // 1 minute

function checkRateLimit(ip) {
  const now = Date.now();
  const record = rateLimits.get(ip) || { count: 0, resetAt: now + RATE_WINDOW };

  if (now > record.resetAt) {
    record.count = 0;
    record.resetAt = now + RATE_WINDOW;
  }

  record.count++;
  rateLimits.set(ip, record);

  return record.count <= RATE_LIMIT;
}

// Pairing codes storage (in-memory for MVP)
const pairingCodes = new Map();

function generatePairingCode() {
  // 8-character alphanumeric (excluding confusing chars like 0/O, 1/I)
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

// Create new session
router.post('/session', (req, res) => {
  const sessionId = uuidv4();
  const session = storage.createSession(sessionId);
  res.json({ sessionId, session });
});

// Get existing session
router.get('/session/:sessionId', (req, res) => {
  const session = storage.getSession(req.params.sessionId);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }
  res.json(session);
});

// Update onboarding step
router.post('/onboard/step', (req, res) => {
  const { sessionId, step, data } = req.body;

  if (!sessionId) {
    return res.status(400).json({ error: 'Session ID required' });
  }

  const session = storage.getSession(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }

  // Merge data into appropriate section
  const updates = {
    currentStep: step
  };

  if (data.user) {
    updates.user = { ...session.user, ...data.user };
  }
  if (data.ai) {
    updates.ai = { ...session.ai, ...data.ai };
  }
  if (data.channels) {
    updates.channels = { ...session.channels, ...data.channels };
  }

  const updated = storage.updateSession(sessionId, updates);
  res.json(updated);
});

// Complete onboarding
router.post('/onboard/complete', (req, res) => {
  const { sessionId } = req.body;

  const updated = storage.updateSession(sessionId, {
    onboardingComplete: true
  });

  if (!updated) {
    return res.status(404).json({ error: 'Session not found' });
  }

  res.json(updated);
});

// =====================================
// PAIRING
// =====================================

// Start pairing for a channel
router.post('/pairing/start', (req, res) => {
  const { sessionId, channel } = req.body;

  if (!sessionId || !channel) {
    return res.status(400).json({ error: 'Session ID and channel required' });
  }

  const code = generatePairingCode();
  const expiresAt = Date.now() + 3600000; // 1 hour

  pairingCodes.set(code, {
    sessionId,
    channel,
    createdAt: Date.now(),
    expiresAt,
    paired: false
  });

  // Channel-specific instructions
  const instructions = {
    telegram: `Message @RajooClawdBot with: /pair ${code}`,
    line: `Add @rajoo-claw and send: pair ${code}`,
    whatsapp: `Coming soon! Use web chat for now.`,
    discord: `DM RajooBot with: !pair ${code}`
  };

  res.json({
    code,
    instructions: instructions[channel] || `Send this code: ${code}`,
    expiresAt
  });
});

// Check pairing status
router.get('/pairing/status', (req, res) => {
  const { code, sessionId } = req.query;

  if (!code) {
    return res.status(400).json({ error: 'Code required' });
  }

  const pairing = pairingCodes.get(code);

  if (!pairing) {
    return res.json({ paired: false, error: 'Invalid code' });
  }

  if (pairing.sessionId !== sessionId) {
    return res.json({ paired: false, error: 'Session mismatch' });
  }

  if (Date.now() > pairing.expiresAt) {
    pairingCodes.delete(code);
    return res.json({ paired: false, error: 'Code expired' });
  }

  res.json({ paired: pairing.paired, channel: pairing.channel });
});

// Confirm pairing (called by channel bots when user sends code)
router.post('/pairing/confirm', (req, res) => {
  const { code, channelUserId, channelMeta } = req.body;

  const pairing = pairingCodes.get(code);

  if (!pairing) {
    return res.status(404).json({ error: 'Invalid code' });
  }

  if (Date.now() > pairing.expiresAt) {
    pairingCodes.delete(code);
    return res.status(400).json({ error: 'Code expired' });
  }

  // Mark as paired
  pairing.paired = true;
  pairing.channelUserId = channelUserId;
  pairing.channelMeta = channelMeta;
  pairingCodes.set(code, pairing);

  // Update session with channel info
  const session = storage.getSession(pairing.sessionId);
  if (session) {
    const channels = session.channels || { primary: 'web', connected: ['web'] };
    if (!channels.connected.includes(pairing.channel)) {
      channels.connected.push(pairing.channel);
    }
    channels[pairing.channel] = {
      userId: channelUserId,
      meta: channelMeta,
      pairedAt: new Date().toISOString()
    };
    storage.updateSession(pairing.sessionId, { channels });
  }

  res.json({ success: true, sessionId: pairing.sessionId });
});

// =====================================
// SETTINGS
// =====================================

// Update AI model
router.post('/settings/model', (req, res) => {
  const { sessionId, model } = req.body;

  if (!sessionId || !model) {
    return res.status(400).json({ error: 'Session ID and model required' });
  }

  const validModels = ['gemini', 'claude'];
  if (!validModels.includes(model)) {
    return res.status(400).json({ error: 'Invalid model' });
  }

  const updated = storage.updateSession(sessionId, { model });

  if (!updated) {
    return res.status(404).json({ error: 'Session not found' });
  }

  res.json({ success: true, model });
});

// =====================================
// CHAT
// =====================================

// Send chat message (non-streaming fallback)
router.post('/chat', async (req, res) => {
  const { sessionId, message } = req.body;
  const ip = req.ip || req.connection.remoteAddress;

  if (!checkRateLimit(ip)) {
    return res.status(429).json({ error: 'Too many requests. Please wait.' });
  }

  const session = storage.getSession(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }

  // Save user message
  storage.addMessage(sessionId, {
    id: uuidv4(),
    role: 'user',
    content: message
  });

  try {
    // Get recent messages for context
    const messages = storage.getMessages(sessionId, 10);

    // Get AI response
    const response = await chat(messages, session.ai, session.user, session.model);

    // Save AI response
    storage.addMessage(sessionId, {
      id: uuidv4(),
      role: 'assistant',
      content: response
    });

    res.json({ response });
  } catch (error) {
    console.error('Chat error:', error);
    res.status(500).json({ error: 'Failed to get response' });
  }
});

// Health check
router.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

module.exports = { apiRouter: router, pairingCodes };
