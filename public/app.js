// OpenClaw Web - Main Application

// State
let state = {
  sessionId: null,
  currentStep: 0,
  user: { name: '', timezone: '' },
  ai: { name: '', emoji: '🧠', vibe: 'casual' },
  model: 'gemini',
  channels: { primary: 'web', connected: ['web'] },
  onboardingComplete: false
};

// SSE Connection
let eventSource = null;
let currentMessageId = null;
let currentMessageEl = null;

// =====================================
// ONBOARDING
// =====================================

const onboarding = {
  selectedChannel: 'web',
  pairingInterval: null,

  init() {
    // Check for existing session
    const savedSession = localStorage.getItem('openclaw_session');
    if (savedSession) {
      const parsed = JSON.parse(savedSession);
      state.sessionId = parsed.sessionId;
      this.loadSession();
    } else {
      this.createSession();
    }

    // Enter key handling
    document.getElementById('user-name').addEventListener('keypress', (e) => {
      if (e.key === 'Enter') this.submitName();
    });
    document.getElementById('ai-name').addEventListener('keypress', (e) => {
      if (e.key === 'Enter') this.submitAiName();
    });
  },

  async createSession() {
    try {
      const res = await fetch('/api/session', { method: 'POST' });
      const data = await res.json();
      state.sessionId = data.sessionId;
      localStorage.setItem('openclaw_session', JSON.stringify({ sessionId: data.sessionId }));
      this.showStep(0);
      // Auto-advance welcome screen
      setTimeout(() => this.showStep(1), 2500);
    } catch (err) {
      console.error('Failed to create session:', err);
    }
  },

  async loadSession() {
    try {
      const res = await fetch(`/api/session/${state.sessionId}`);
      if (res.ok) {
        const session = await res.json();
        state = { ...state, ...session };

        if (session.onboardingComplete) {
          this.completeOnboarding();
        } else {
          // Resume at last step
          this.showStep(session.currentStep || 0);
          if (session.currentStep === 0) {
            setTimeout(() => this.showStep(1), 2500);
          }
        }
      } else {
        // Session not found, create new
        localStorage.removeItem('openclaw_session');
        this.createSession();
      }
    } catch (err) {
      console.error('Failed to load session:', err);
      this.createSession();
    }
  },

  showStep(step) {
    state.currentStep = step;

    // Hide all screens, show current
    document.querySelectorAll('.screen').forEach(el => {
      el.classList.remove('active');
    });

    // Handle special step names like "6b"
    const screen = document.querySelector(`.screen[data-step="${step}"]`);
    if (screen) {
      screen.classList.add('active');
    }

    // Focus inputs
    if (step === 1) {
      setTimeout(() => document.getElementById('user-name').focus(), 400);
    } else if (step === 3) {
      setTimeout(() => document.getElementById('ai-name').focus(), 400);
    }

    // Update dynamic content
    if (step === 2) {
      this.updateTimezone();
    } else if (step === 4) {
      document.getElementById('ai-name-display').textContent = state.ai.name;
    } else if (step === '6b') {
      this.startPairing();
    } else if (step === 7) {
      this.showSuccess();
    }
  },

  async saveStep(data) {
    try {
      await fetch('/api/onboard/step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: state.sessionId,
          step: state.currentStep,
          data
        })
      });
    } catch (err) {
      console.error('Failed to save step:', err);
    }
  },

  // Step 1: Name
  submitName() {
    const input = document.getElementById('user-name');
    const name = input.value.trim();
    if (name.length < 1) {
      input.focus();
      return;
    }
    state.user.name = name;
    this.saveStep({ user: { name } });
    this.showStep(2);
  },

  // Step 2: Timezone
  updateTimezone() {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    state.user.timezone = tz;
    document.getElementById('detected-tz').textContent = tz.replace('_', ' ');
    document.getElementById('greeting-name').textContent = state.user.name;

    // Update time every second
    this.updateTime();
    this.timeInterval = setInterval(() => this.updateTime(), 1000);
  },

  updateTime() {
    const now = new Date();
    const time = now.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZone: state.user.timezone
    });
    document.getElementById('current-time').textContent = time;
  },

  confirmTimezone() {
    clearInterval(this.timeInterval);
    this.saveStep({ user: { timezone: state.user.timezone } });
    this.showStep(3);
  },

  changeTimezone() {
    const tz = prompt('Enter timezone (e.g., America/New_York, Europe/London, Asia/Tokyo):');
    if (tz) {
      state.user.timezone = tz;
      this.updateTimezone();
    }
  },

  // Step 3: AI Name
  pickAiName(name) {
    document.getElementById('ai-name').value = name;
    this.submitAiName();
  },

  submitAiName() {
    const input = document.getElementById('ai-name');
    const name = input.value.trim();
    if (name.length < 2) {
      input.focus();
      return;
    }
    state.ai.name = name;
    this.saveStep({ ai: { name } });
    this.showStep(4);
  },

  // Step 4: Emoji
  pickEmoji(emoji) {
    // Update selection UI
    document.querySelectorAll('.emoji-btn').forEach(el => {
      el.classList.remove('selected');
    });
    event.target.classList.add('selected');

    state.ai.emoji = emoji;
    this.saveStep({ ai: { emoji } });

    // Auto-advance after brief delay
    setTimeout(() => this.showStep(5), 300);
  },

  // Step 5: Vibe
  pickVibe(vibe) {
    state.ai.vibe = vibe;
    this.saveStep({ ai: { vibe } });
    this.showStep(6);
  },

  // Step 6: Channel Selection
  selectChannel(channel) {
    this.selectedChannel = channel;

    // Update UI
    document.querySelectorAll('.channel-card').forEach(el => {
      el.classList.remove('selected');
    });
    event.target.closest('.channel-card').classList.add('selected');
  },

  confirmChannel() {
    state.channels.primary = this.selectedChannel;
    this.saveStep({ channels: { primary: this.selectedChannel } });

    if (this.selectedChannel === 'web') {
      // Skip pairing, go to success
      this.showStep(7);
    } else {
      // Show pairing screen
      this.showStep('6b');
    }
  },

  // Step 6b: Channel Pairing
  async startPairing() {
    const channelNames = {
      telegram: 'Telegram',
      line: 'LINE',
      whatsapp: 'WhatsApp',
      discord: 'Discord'
    };

    document.getElementById('pairing-channel-name').textContent = channelNames[this.selectedChannel] || this.selectedChannel;

    // Get pairing code from server
    try {
      const res = await fetch('/api/pairing/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: state.sessionId,
          channel: this.selectedChannel
        })
      });

      const data = await res.json();

      document.getElementById('pairing-code').textContent = data.code;
      document.getElementById('pairing-instructions').textContent = data.instructions;

      // Show QR code if available
      if (data.qrCode) {
        document.getElementById('pairing-qr').innerHTML = `<img src="${data.qrCode}" alt="QR Code">`;
      }

      // Poll for pairing status
      this.pairingInterval = setInterval(() => this.checkPairingStatus(data.code), 3000);

    } catch (err) {
      console.error('Failed to start pairing:', err);
      document.getElementById('pairing-code').textContent = 'ERROR';
    }
  },

  async checkPairingStatus(code) {
    try {
      const res = await fetch(`/api/pairing/status?code=${code}&sessionId=${state.sessionId}`);
      const data = await res.json();

      if (data.paired) {
        clearInterval(this.pairingInterval);
        document.getElementById('pairing-status').classList.add('connected');
        document.getElementById('pairing-status').innerHTML = `
          <span class="status-dot"></span>
          Connected!
        `;

        // Add to connected channels
        if (!state.channels.connected.includes(this.selectedChannel)) {
          state.channels.connected.push(this.selectedChannel);
        }

        // Auto-advance after brief celebration
        setTimeout(() => this.showStep(7), 1500);
      }
    } catch (err) {
      console.error('Failed to check pairing status:', err);
    }
  },

  skipPairing() {
    clearInterval(this.pairingInterval);
    this.showStep(7);
  },

  // Step 7: Success
  showSuccess() {
    document.getElementById('success-emoji').textContent = state.ai.emoji;
    document.getElementById('final-ai-name').textContent = state.ai.name;
    document.getElementById('final-user-name').textContent = state.user.name;

    // Confetti!
    this.launchConfetti();

    // Mark complete
    fetch('/api/onboard/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: state.sessionId })
    });
  },

  launchConfetti() {
    const container = document.getElementById('confetti-container');
    const colors = ['#6366f1', '#22c55e', '#f59e0b', '#ec4899', '#14b8a6'];

    for (let i = 0; i < 100; i++) {
      const confetti = document.createElement('div');
      confetti.className = 'confetti';
      confetti.style.left = Math.random() * 100 + 'vw';
      confetti.style.background = colors[Math.floor(Math.random() * colors.length)];
      confetti.style.animationDelay = Math.random() * 2 + 's';
      confetti.style.animationDuration = (2 + Math.random() * 2) + 's';
      container.appendChild(confetti);
    }

    // Clean up after animation
    setTimeout(() => {
      container.innerHTML = '';
    }, 5000);
  },

  startChatting() {
    state.onboardingComplete = true;
    this.completeOnboarding();
  },

  completeOnboarding() {
    document.getElementById('onboarding').classList.add('hidden');
    document.getElementById('chat').classList.remove('hidden');

    // Update chat header
    document.getElementById('chat-emoji').textContent = state.ai.emoji;
    document.getElementById('chat-name').textContent = state.ai.name;

    // Update settings
    settings.updateDisplay();

    // Connect SSE
    chat.init();

    // Focus input
    document.getElementById('message-input').focus();
  }
};

// =====================================
// CHAT
// =====================================

const chat = {
  init() {
    // Set up SSE connection
    eventSource = new EventSource(`/sse/chat/${state.sessionId}`);

    eventSource.addEventListener('connected', (e) => {
      console.log('SSE connected');
    });

    eventSource.addEventListener('typing', (e) => {
      this.showTyping();
    });

    eventSource.addEventListener('message_start', (e) => {
      const data = JSON.parse(e.data);
      currentMessageId = data.id;
      this.hideTyping();
      this.startMessage(data.id);
    });

    eventSource.addEventListener('message_chunk', (e) => {
      const data = JSON.parse(e.data);
      this.appendChunk(data.text);
    });

    eventSource.addEventListener('message_end', (e) => {
      currentMessageId = null;
      currentMessageEl = null;
    });

    eventSource.addEventListener('error', (e) => {
      try {
        const data = JSON.parse(e.data);
        this.hideTyping();
        this.addMessage('assistant', data.message || 'Something went wrong.');
      } catch {
        // SSE connection error
      }
    });

    eventSource.onerror = () => {
      console.log('SSE connection error, reconnecting...');
    };

    // Enter key to send
    document.getElementById('message-input').addEventListener('keypress', (e) => {
      if (e.key === 'Enter') this.send();
    });
  },

  async send() {
    const input = document.getElementById('message-input');
    const message = input.value.trim();
    if (!message) return;

    // Show user message
    this.addMessage('user', message);
    input.value = '';

    // Disable button while processing
    const btn = document.getElementById('send-btn');
    btn.disabled = true;

    try {
      await fetch(`/sse/chat/${state.sessionId}/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, model: state.model })
      });
    } catch (err) {
      console.error('Failed to send message:', err);
      this.addMessage('assistant', 'Failed to send. Please try again.');
    }

    btn.disabled = false;
  },

  addMessage(role, content) {
    const container = document.getElementById('messages');
    const el = document.createElement('div');
    el.className = `message ${role}`;
    el.textContent = content;
    container.appendChild(el);
    container.scrollTop = container.scrollHeight;
    return el;
  },

  showTyping() {
    this.hideTyping(); // Remove existing
    const container = document.getElementById('messages');
    const el = document.createElement('div');
    el.className = 'message typing';
    el.id = 'typing-indicator';
    el.innerHTML = `
      <div class="typing-indicator">
        <span></span><span></span><span></span>
      </div>
    `;
    container.appendChild(el);
    container.scrollTop = container.scrollHeight;
  },

  hideTyping() {
    const el = document.getElementById('typing-indicator');
    if (el) el.remove();
  },

  startMessage(id) {
    const container = document.getElementById('messages');
    const el = document.createElement('div');
    el.className = 'message assistant';
    el.id = `msg-${id}`;
    container.appendChild(el);
    currentMessageEl = el;
    container.scrollTop = container.scrollHeight;
  },

  appendChunk(text) {
    if (currentMessageEl) {
      currentMessageEl.textContent += text;
      const container = document.getElementById('messages');
      container.scrollTop = container.scrollHeight;
    }
  }
};

// =====================================
// SETTINGS
// =====================================

const settings = {
  toggle() {
    const panel = document.getElementById('settings-panel');
    panel.classList.toggle('hidden');
  },

  updateDisplay() {
    document.getElementById('settings-user-name').textContent = state.user.name || '-';
    document.getElementById('settings-timezone').textContent = state.user.timezone || '-';
    document.getElementById('settings-ai-name').textContent = `${state.ai.emoji} ${state.ai.name}` || '-';
    document.getElementById('settings-ai-vibe').textContent = state.ai.vibe || '-';

    // Update connected channels
    this.updateChannelsDisplay();

    // Update selected model
    document.querySelectorAll('.model-card').forEach(el => {
      el.classList.toggle('selected', el.dataset.model === state.model);
    });
  },

  updateChannelsDisplay() {
    const container = document.getElementById('connected-channels');
    const icons = {
      web: '🌐',
      telegram: '✈️',
      line: '💬',
      whatsapp: '📱',
      discord: '🎮'
    };

    container.innerHTML = state.channels.connected.map(ch => `
      <div class="channel-item connected">
        <span class="channel-icon">${icons[ch] || '📡'}</span>
        <span class="channel-name">${ch.charAt(0).toUpperCase() + ch.slice(1)}</span>
        <span class="status-badge connected">Connected</span>
      </div>
    `).join('');
  },

  async selectModel(model) {
    state.model = model;

    // Update UI
    document.querySelectorAll('.model-card').forEach(el => {
      el.classList.toggle('selected', el.dataset.model === model);
    });

    // Save to server
    try {
      await fetch('/api/settings/model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: state.sessionId, model })
      });
    } catch (err) {
      console.error('Failed to save model:', err);
    }
  },

  addChannel() {
    this.toggle(); // Close settings
    channelModal.open();
  },

  resetAccount() {
    if (confirm('This will delete all your data and start fresh. Are you sure?')) {
      localStorage.removeItem('openclaw_session');
      window.location.reload();
    }
  }
};

// =====================================
// CHANNEL MODAL
// =====================================

const channelModal = {
  currentChannel: null,
  pairingInterval: null,

  open() {
    document.getElementById('channel-modal').classList.remove('hidden');
    document.getElementById('modal-pairing-area').classList.add('hidden');
  },

  close() {
    document.getElementById('channel-modal').classList.add('hidden');
    if (this.pairingInterval) {
      clearInterval(this.pairingInterval);
    }
  },

  async startPairing(channel) {
    this.currentChannel = channel;

    const instructions = {
      telegram: 'Send this code to @OpenClawBot on Telegram',
      line: 'Add @openclaw as a friend and send this code',
      whatsapp: 'Message +1-XXX-XXX-XXXX with this code',
      discord: 'DM OpenClawBot with this code'
    };

    document.getElementById('modal-instructions').textContent = instructions[channel] || 'Send this code to connect';
    document.getElementById('modal-pairing-area').classList.remove('hidden');
    document.getElementById('modal-code').textContent = 'Loading...';

    try {
      const res = await fetch('/api/pairing/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: state.sessionId,
          channel
        })
      });

      const data = await res.json();
      document.getElementById('modal-code').textContent = data.code;

      // Poll for status
      this.pairingInterval = setInterval(() => this.checkStatus(data.code), 3000);

    } catch (err) {
      console.error('Failed to start pairing:', err);
      document.getElementById('modal-code').textContent = 'ERROR';
    }
  },

  async checkStatus(code) {
    try {
      const res = await fetch(`/api/pairing/status?code=${code}&sessionId=${state.sessionId}`);
      const data = await res.json();

      if (data.paired) {
        clearInterval(this.pairingInterval);

        // Update state
        if (!state.channels.connected.includes(this.currentChannel)) {
          state.channels.connected.push(this.currentChannel);
        }

        // Update UI
        document.getElementById('modal-pairing-status').classList.add('connected');
        document.getElementById('modal-pairing-status').innerHTML = `
          <span class="status-dot"></span>
          Connected!
        `;

        // Close modal after delay
        setTimeout(() => {
          this.close();
          settings.updateChannelsDisplay();
          settings.toggle(); // Reopen settings to show new channel
        }, 1500);
      }
    } catch (err) {
      console.error('Failed to check status:', err);
    }
  }
};

// =====================================
// INIT
// =====================================

document.addEventListener('DOMContentLoaded', () => {
  onboarding.init();
});
