const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(process.env.HOME || '/home/ec2-user', '.clawdbot', 'web-users');

// Ensure directories exist
function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

ensureDir(path.join(DATA_DIR, 'sessions'));
ensureDir(path.join(DATA_DIR, 'profiles'));

// Session management
function getSession(sessionId) {
  const filePath = path.join(DATA_DIR, 'sessions', `${sessionId}.json`);
  if (fs.existsSync(filePath)) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  }
  return null;
}

function saveSession(sessionId, data) {
  const filePath = path.join(DATA_DIR, 'sessions', `${sessionId}.json`);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

function createSession(sessionId) {
  const session = {
    sessionId,
    createdAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
    onboardingComplete: false,
    currentStep: 0,
    user: {
      name: '',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
    },
    ai: {
      name: '',
      emoji: '',
      vibe: 'casual'
    },
    model: 'gemini',
    channels: {
      primary: 'web',
      connected: ['web']
    },
    messages: []
  };
  saveSession(sessionId, session);
  return session;
}

function updateSession(sessionId, updates) {
  const session = getSession(sessionId);
  if (!session) return null;

  const updated = {
    ...session,
    ...updates,
    lastActiveAt: new Date().toISOString()
  };
  saveSession(sessionId, updated);
  return updated;
}

// Message history
function addMessage(sessionId, message) {
  const session = getSession(sessionId);
  if (!session) return null;

  session.messages.push({
    ...message,
    timestamp: new Date().toISOString()
  });

  // Keep last 100 messages in session
  if (session.messages.length > 100) {
    session.messages = session.messages.slice(-100);
  }

  saveSession(sessionId, session);
  return session;
}

function getMessages(sessionId, limit = 50) {
  const session = getSession(sessionId);
  if (!session) return [];
  return session.messages.slice(-limit);
}

module.exports = {
  getSession,
  saveSession,
  createSession,
  updateSession,
  addMessage,
  getMessages
};
