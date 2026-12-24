// AXIS // lib/readerAiServer.js
// Ultra-fast Reader AI for instant translations & passage explanations.
// Primary: Gemini 2.5 Flash-Lite (fast, high-accuracy Arabic & English nuance)
// Fallback: Groq (llama-3.3-70b-versatile / llama-3.1-8b-instant, sub-second)

const FAST_GEMINI_MODEL = process.env.GEMINI_READER_MODEL || process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
const FAST_GROQ_MODEL = process.env.GROQ_READER_MODEL || 'llama-3.3-70b-versatile';
const INSTANT_GROQ_MODEL = 'llama-3.1-8b-instant';

const TARGET_LANG_LABELS = {
  ar: 'Modern Standard Arabic (clear, natural, readable — never robotic)',
  arz: 'Egyptian Arabic (natural everyday Egyptian phrasing, clear and accurate)',
  en: 'clear natural English',
  fr: 'clear natural French',
  de: 'clear natural German',
  es: 'clear natural Spanish'
};

function buildPrompt({ mode, text, targetLang, question, bookTitle }) {
  const cleanText = String(text || '').trim().slice(0, 2200);
  const bookHint = bookTitle ? `Book: "${String(bookTitle).trim().slice(0, 120)}"\n` : '';
  const wordCount = cleanText.split(/\s+/).filter(Boolean).length;

  if (mode === 'translate') {
    const langDesc = TARGET_LANG_LABELS[targetLang] || TARGET_LANG_LABELS.ar;
    if (wordCount <= 5) {
      return [
        `Translate this short phrase/word into ${langDesc}.`,
        bookHint,
        `Text: "${cleanText}"`,
        '',
        'Return ONLY valid JSON: {"answer":"<translation>","nuance":"<optional 1 short line of context/part-of-speech in the same target language, or empty string>"}',
        'No markdown fences, no filler.'
      ].join('\n');
    }
    return [
      `Translate the passage below into ${langDesc}. Keep the meaning sharp and natural.`,
      bookHint,
      `Passage:\n"""\n${cleanText}\n"""`,
      '',
      'Return ONLY valid JSON: {"answer":"<natural translation>","nuance":""}',
      'No markdown fences, no commentary.'
    ].join('\n');
  }

  const langRule = targetLang === 'ar'
    ? 'Reply in clear natural Arabic.'
    : targetLang === 'arz'
      ? 'Reply in clear natural Egyptian Arabic.'
      : 'Reply in clear natural English.';

  if (mode === 'explain') {
    return [
      `Explain this book passage simply and directly in 2-4 crisp sentences. ${langRule}`,
      bookHint,
      `Passage:\n"""\n${cleanText}\n"""`,
      '',
      'Return ONLY valid JSON: {"answer":"<plain explanation>","nuance":""}'
    ].join('\n');
  }

  if (mode === 'keypoint') {
    return [
      `Give the single core takeaway of this passage in 1-2 sharp sentences. ${langRule}`,
      bookHint,
      `Passage:\n"""\n${cleanText}\n"""`,
      '',
      'Return ONLY valid JSON: {"answer":"<core takeaway>","nuance":""}'
    ].join('\n');
  }

  const userQ = String(question || 'Explain this passage clearly.').trim().slice(0, 400);
  return [
    `Answer the reader's question about this passage concisely (2-5 sentences max, zero fluff).`,
    bookHint,
    `Passage:\n"""\n${cleanText}\n"""`,
    `Question: ${userQ}`,
    '',
    'Return ONLY valid JSON: {"answer":"<concise answer>","nuance":""}'
  ].join('\n');
}

function parseAiPayload(raw) {
  const cleaned = String(raw || '').trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const s = cleaned.indexOf('{');
  const e = cleaned.lastIndexOf('}');
  if (s !== -1 && e > s) {
    try {
      const obj = JSON.parse(cleaned.slice(s, e + 1));
      if (obj && typeof obj.answer === 'string' && obj.answer.trim()) {
        return {
          answer: obj.answer.trim(),
          nuance: typeof obj.nuance === 'string' ? obj.nuance.trim() : ''
        };
      }
    } catch {}
  }
  return { answer: cleaned, nuance: '' };
}

async function callGeminiFast(prompt) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY_MISSING');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(FAST_GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 700,
          responseMimeType: 'application/json'
        }
      })
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`GEMINI_${resp.status}: ${errText.slice(0, 140)}`);
    }
    const data = await resp.json();
    const content = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!content.trim()) throw new Error('GEMINI_EMPTY');
    return {
      ...parseAiPayload(content),
      provider: 'gemini',
      model: FAST_GEMINI_MODEL
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callGroqFast(prompt, instant = false) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY_MISSING');

  const model = instant ? INSTANT_GROQ_MODEL : FAST_GROQ_MODEL;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 700,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'You are a razor-fast, accurate literary translator and reading assistant. Return valid JSON only.' },
          { role: 'user', content: prompt }
        ]
      })
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`GROQ_${resp.status}: ${errText.slice(0, 140)}`);
    }
    const data = await resp.json();
    const content = data?.choices?.[0]?.message?.content || '';
    if (!content.trim()) throw new Error('GROQ_EMPTY');
    return {
      ...parseAiPayload(content),
      provider: 'groq',
      model
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runReaderAiAssist({ mode = 'translate', text = '', targetLang = 'ar', question = '', bookTitle = '', speed = 'auto' } = {}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) throw new Error('TEXT REQUIRED');

  const hasGemini = !!process.env.GEMINI_API_KEY;
  const hasGroq = !!process.env.GROQ_API_KEY;
  if (!hasGemini && !hasGroq) {
    throw new Error('NO AI KEY CONFIGURED (set GEMINI_API_KEY or GROQ_API_KEY in Vercel)');
  }

  const prompt = buildPrompt({ mode, text: cleanText, targetLang, question, bookTitle });
  const startedAt = Date.now();

  // Order: if speed === 'groq' (or no Gemini key), try Groq instant first; otherwise Gemini Flash-Lite -> Groq fallback.
  const chain = [];
  if (speed === 'groq' && hasGroq) {
    chain.push(() => callGroqFast(prompt, mode === 'translate' && cleanText.length < 320));
    if (hasGemini) chain.push(() => callGeminiFast(prompt));
  } else {
    if (hasGemini) chain.push(() => callGeminiFast(prompt));
    if (hasGroq) chain.push(() => callGroqFast(prompt, false));
  }

  let lastErr = null;
  for (const run of chain) {
    try {
      const result = await run();
      return {
        ...result,
        latencyMs: Date.now() - startedAt
      };
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error('READER AI FAILED');
}
