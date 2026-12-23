// AXIS // Fixed weekday split spec: Sun / Mon / Tue (+ optional Wed).
// Missing a day never shifts the schedule; logging never auto-rotates.
import assert from 'node:assert/strict';

process.env.TELEGRAM_BOT_TOKEN = 'test-token';
process.env.AXIS_MASTER_CHAT_ID = '111';
process.env.SUPABASE_URL = 'https://mock.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
delete process.env.GROQ_API_KEY;

const sentMessages = [];
const editedMessages = [];

global.fetch = async (url, options = {}) => {
  const u = String(url);
  const method = String(options.method || 'GET').toUpperCase();
  if (u.includes('/sendMessage')) {
    sentMessages.push(JSON.parse(options.body));
    return { ok: true, status: 200, json: async () => ({ ok: true, result: {} }), text: async () => 'ok' };
  }
  if (u.includes('/editMessageText')) {
    editedMessages.push(JSON.parse(options.body));
    return { ok: true, status: 200, json: async () => ({ ok: true, result: {} }), text: async () => 'ok' };
  }
  if (u.includes('api.telegram.org')) {
    return { ok: true, status: 200, json: async () => ({ ok: true, result: {} }), text: async () => 'ok' };
  }
  if (method === 'POST' && /fitness_sessions(\?|$)/.test(u)) {
    let posted = {};
    try { posted = JSON.parse(options.body); } catch {}
    const body = [{ id: 'sess-1', split_name: posted.split_name, logged_at: posted.logged_at || new Date().toISOString() }];
    return { ok: true, status: 201, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => null } };
  }
  if (method === 'POST' && /fitness_sets(\?|$)/.test(u)) {
    const arr = JSON.parse(options.body);
    const body = (Array.isArray(arr) ? arr : [arr]).map((r, i) => ({ id: `set-${i}`, ...r }));
    return { ok: true, status: 201, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => null } };
  }
  const body = [{}];
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => null } };
};

const { default: handler } = await import('./api/telegram.js');
const { FIXED_SPLIT_ORDER, getScheduledSplitForDate, getNextScheduledSplitForDate } = await import('./lib/fitnessServer.js');

function createRes() {
  return { statusCode: 200, payload: null, status(c) { this.statusCode = c; return this; }, json(d) { this.payload = d; return this; } };
}
const post = (body) => { const res = createRes(); return handler({ method: 'POST', body }, res).then(() => res); };

// 1) Fixed weekday mapping (Cairo midday)
assert.deepEqual(FIXED_SPLIT_ORDER, [
  'Sun — Upper Push',
  'Mon — Lower + Hinge',
  'Tue — Upper Pull',
  'Wed — Bonus (Optional)'
]);
assert.equal(getScheduledSplitForDate(new Date('2026-12-20T12:00:00+02:00')), 'Sun — Upper Push');
assert.equal(getScheduledSplitForDate(new Date('2026-12-21T12:00:00+02:00')), 'Mon — Lower + Hinge');
assert.equal(getScheduledSplitForDate(new Date('2026-12-22T12:00:00+02:00')), 'Tue — Upper Pull');
assert.equal(getScheduledSplitForDate(new Date('2026-12-23T12:00:00+02:00')), 'Wed — Bonus (Optional)');
assert.equal(getScheduledSplitForDate(new Date('2026-12-24T12:00:00+02:00')), null); // Thu rest
assert.equal(getNextScheduledSplitForDate(new Date('2026-12-24T12:00:00+02:00')), 'Sun — Upper Push');

// 2) /log shows today's fixed schedule immediately (never asks first-run rotation)
let res = await post({ update_id: 700001, message: { chat: { id: 111 }, text: '/log' } });
assert.equal(res.payload.status, 'WORKOUT_PROMPT_SENT');
let msg = sentMessages.at(-1);
assert.ok(msg.text.includes('WORKOUT // FIXED SCHEDULE'), msg.text);

// 3) /split sun, mon, tue, wed, rules
for (const [cmd, expected] of [
  ['/split sun', 'SUN — UPPER PUSH + WIDTH'],
  ['/split mon', 'MON — LOWER + SAFE HINGE'],
  ['/split tue', 'TUE — UPPER PULL + PRIORITIES'],
  ['/split wed', 'WED — OPTIONAL BONUS'],
  ['/split rules', 'EFFORT & PROGRESSION RULES']
]) {
  res = await post({ update_id: 700010 + sentMessages.length, message: { chat: { id: 111 }, text: cmd } });
  assert.equal(res.payload.status, 'SPLIT_SENT');
  assert.ok(sentMessages.at(-1).text.includes(expected), `${cmd} missing ${expected}`);
}

// 4) Logging a workout syncs cleanly and never auto-rotates
res = await post({ update_id: 700099, message: { chat: { id: 111 }, text: 'Incline Smith Press 20x8 20x7\nCable Lateral Raise 12.5x12' } });
assert.equal(res.payload.status, 'FITNESS_SYNCED');
msg = sentMessages.at(-1);
assert.ok(msg.text.includes('fixed schedule'), msg.text);

console.log('test_telegram_split: PASS');
