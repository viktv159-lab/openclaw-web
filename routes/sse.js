const express = require('express');
const { v4: uuidv4 } = require('uuid');
const storage = require('../lib/storage');
const { streamChat } = require('../lib/ai');

const router = express.Router();

// Active SSE connections
const connections = new Map();

// SSE stream endpoint
router.get('/chat/:sessionId', (req, res) => {
  const { sessionId } = req.params;

  // SSE headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  // Send initial connection event
  res.write(`event: connected\ndata: {"sessionId":"${sessionId}"}\n\n`);

  // Store connection
  connections.set(sessionId, res);

  // Heartbeat every 30s to keep connection alive
  const heartbeat = setInterval(() => {
    res.write(':heartbeat\n\n');
  }, 30000);

  // Cleanup on close
  req.on('close', () => {
    clearInterval(heartbeat);
    connections.delete(sessionId);
  });
});

// Send message and stream response
router.post('/chat/:sessionId/message', async (req, res) => {
  const { sessionId } = req.params;
  const { message, model } = req.body;

  const session = storage.getSession(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const sseConnection = connections.get(sessionId);
  if (!sseConnection) {
    return res.status(400).json({ error: 'No active SSE connection' });
  }

  // Use model from request, session, or default to gemini
  const selectedModel = model || session.model || 'gemini';

  // Save user message
  const userMsgId = uuidv4();
  storage.addMessage(sessionId, {
    id: userMsgId,
    role: 'user',
    content: message
  });

  // Acknowledge receipt
  res.json({ messageId: userMsgId, status: 'processing' });

  // Stream AI response via SSE
  const aiMsgId = uuidv4();

  try {
    // Send typing indicator
    sendEvent(sessionId, 'typing', { status: 'start' });

    // Send message start
    sendEvent(sessionId, 'message_start', { id: aiMsgId });

    // Get messages for context
    const messages = storage.getMessages(sessionId, 10);

    // Stream the response with selected model
    let fullResponse = '';
    await streamChat(messages, session.ai, session.user, (chunk) => {
      fullResponse += chunk;
      sendEvent(sessionId, 'message_chunk', { id: aiMsgId, text: chunk });
    }, selectedModel);

    // Send message end
    sendEvent(sessionId, 'message_end', { id: aiMsgId, text: fullResponse });

    // Save complete response
    storage.addMessage(sessionId, {
      id: aiMsgId,
      role: 'assistant',
      content: fullResponse,
      model: selectedModel
    });

  } catch (error) {
    console.error('Stream error:', error);
    sendEvent(sessionId, 'error', {
      code: 'stream_error',
      message: 'Something went wrong. Please try again.'
    });
  }
});

// Helper to send SSE events
function sendEvent(sessionId, event, data) {
  const conn = connections.get(sessionId);
  if (conn) {
    conn.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}

module.exports = { sseRouter: router, connections, sendEvent };
