require('dotenv').config();
const express = require('express');
const path = require('path');
const { apiRouter } = require('./routes/api');
const { sseRouter, connections } = require('./routes/sse');

const app = express();

// Middleware
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Routes
app.use('/api', apiRouter);
app.use('/sse', sseRouter);

// SPA fallback - serve index.html for all other routes
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`
  ╔═══════════════════════════════════════╗
  ║                                       ║
  ║   OpenClaw Web is running!            ║
  ║   http://localhost:${PORT}              ║
  ║                                       ║
  ╚═══════════════════════════════════════╝
  `);
});

module.exports = { app, connections };
