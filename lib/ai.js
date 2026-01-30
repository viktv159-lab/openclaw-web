const axios = require('axios');

// Build system prompt based on AI personality
function buildSystemPrompt(aiConfig, userConfig) {
  const { name, emoji, vibe } = aiConfig;
  const userName = userConfig.name || 'friend';

  const vibeInstructions = {
    casual: `You're friendly, warm, and conversational. Use casual language. Be helpful but not formal.`,
    professional: `You're polite, clear, and professional. Be helpful and courteous. Maintain a respectful tone.`,
    snarky: `You're witty, slightly sarcastic, but ultimately helpful. Add humor and personality. Be clever but not mean.`
  };

  return `You are ${name} ${emoji}, a personal AI assistant.
Your user's name is ${userName}.
${vibeInstructions[vibe] || vibeInstructions.casual}

Keep responses concise - aim for 1-3 sentences unless more detail is needed.
Be genuinely helpful. Remember context from the conversation.`;
}

// Stream chat response - model router
async function streamChat(messages, aiConfig, userConfig, onChunk, model = 'gemini') {
  if (model === 'claude') {
    return streamClaude(messages, aiConfig, userConfig, onChunk);
  }
  return streamGemini(messages, aiConfig, userConfig, onChunk);
}

// Non-streaming chat - model router
async function chat(messages, aiConfig, userConfig, model = 'gemini') {
  if (model === 'claude') {
    return chatClaude(messages, aiConfig, userConfig);
  }
  return chatGemini(messages, aiConfig, userConfig);
}

// =====================================
// GEMINI (Default - Free)
// =====================================

async function streamGemini(messages, aiConfig, userConfig, onChunk) {
  const systemPrompt = buildSystemPrompt(aiConfig, userConfig);
  const apiKey = process.env.GEMINI_API_KEY;

  // Format messages for Gemini
  const contents = [];
  for (const m of messages) {
    contents.push({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }]
    });
  }

  try {
    const response = await axios.post(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:streamGenerateContent?alt=sse&key=${apiKey}`,
      {
        contents,
        systemInstruction: { parts: [{ text: systemPrompt }] },
        generationConfig: { temperature: 0.7, maxOutputTokens: 500 }
      },
      { headers: { 'Content-Type': 'application/json' }, responseType: 'stream' }
    );

    let fullContent = '';
    let buffer = '';

    return new Promise((resolve, reject) => {
      response.data.on('data', (chunk) => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const json = JSON.parse(line.slice(6));
              const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
              if (text) {
                fullContent += text;
                onChunk(text);
              }
            } catch (e) { /* skip */ }
          }
        }
      });

      response.data.on('end', () => resolve(fullContent));
      response.data.on('error', reject);
    });
  } catch (error) {
    console.error('Gemini API error:', error.response?.data || error.message);
    throw new Error('Failed to get AI response');
  }
}

async function chatGemini(messages, aiConfig, userConfig) {
  const systemPrompt = buildSystemPrompt(aiConfig, userConfig);
  const apiKey = process.env.GEMINI_API_KEY;

  const contents = [];
  for (const m of messages) {
    contents.push({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }]
    });
  }

  const response = await axios.post(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`,
    {
      contents,
      systemInstruction: { parts: [{ text: systemPrompt }] },
      generationConfig: { temperature: 0.7, maxOutputTokens: 500 }
    },
    { headers: { 'Content-Type': 'application/json' } }
  );

  return response.data.candidates[0].content.parts[0].text;
}

// =====================================
// CLAUDE (Premium)
// =====================================

async function streamClaude(messages, aiConfig, userConfig, onChunk) {
  const systemPrompt = buildSystemPrompt(aiConfig, userConfig);
  const apiKey = process.env.ANTHROPIC_API_KEY;

  if (!apiKey) {
    throw new Error('Claude API key not configured');
  }

  // Format messages for Claude
  const formattedMessages = messages.map(m => ({
    role: m.role,
    content: m.content
  }));

  try {
    const response = await axios.post(
      'https://api.anthropic.com/v1/messages',
      {
        model: 'claude-sonnet-4-20250514',
        max_tokens: 500,
        system: systemPrompt,
        messages: formattedMessages,
        stream: true
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        responseType: 'stream'
      }
    );

    let fullContent = '';
    let buffer = '';

    return new Promise((resolve, reject) => {
      response.data.on('data', (chunk) => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const json = JSON.parse(line.slice(6));
              if (json.type === 'content_block_delta' && json.delta?.text) {
                fullContent += json.delta.text;
                onChunk(json.delta.text);
              }
            } catch (e) { /* skip */ }
          }
        }
      });

      response.data.on('end', () => resolve(fullContent));
      response.data.on('error', reject);
    });
  } catch (error) {
    console.error('Claude API error:', error.response?.data || error.message);
    throw new Error('Failed to get Claude response');
  }
}

async function chatClaude(messages, aiConfig, userConfig) {
  const systemPrompt = buildSystemPrompt(aiConfig, userConfig);
  const apiKey = process.env.ANTHROPIC_API_KEY;

  if (!apiKey) {
    throw new Error('Claude API key not configured');
  }

  const formattedMessages = messages.map(m => ({
    role: m.role,
    content: m.content
  }));

  const response = await axios.post(
    'https://api.anthropic.com/v1/messages',
    {
      model: 'claude-sonnet-4-20250514',
      max_tokens: 500,
      system: systemPrompt,
      messages: formattedMessages
    },
    {
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      }
    }
  );

  return response.data.content[0].text;
}

module.exports = { streamChat, chat, buildSystemPrompt };
