import { currentAxisDayKey } from './coreDataServer.js';
import { supabaseHeaders, supabaseRequest } from './supabaseServer.js';

const MUSIC_ROW_ID = 'axis_music_study_v1';
const MAX_DAILY_LOGS = 120;
const MAX_CUSTOM_CARDS = 400;
const MAX_LISTENING_LOG = 120;

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function clamp(n, min, max, fallback) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function trimDayMap(mapObj, maxDays = MAX_DAILY_LOGS) {
  if (!isPlainObject(mapObj)) return {};
  const keys = Object.keys(mapObj).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  const kept = keys.slice(-maxDays);
  const out = {};
  for (const k of kept) out[k] = mapObj[k];
  return out;
}

export function defaultMusicStudyState() {
  return {
    settings: {
      dailyNewLimit: 8,
      focusCategory: 'all'
    },
    cards: {},
    edits: {},
    suspended: [],
    customCards: [],
    dailyLogs: {},
    earStats: {},
    dojoProgress: {},
    listeningLog: [],
    thawra: {
      paletteNotes: {
        pigeon_dark: '',
        opium_float: '',
        parker_room: ''
      },
      projectNotes: {
        thawra: ''
      }
    },
    updatedAt: null
  };
}

export function sanitizeMusicStudyState(raw = {}) {
  const base = defaultMusicStudyState();
  const src = isPlainObject(raw) ? raw : {};

  const rawSettings = isPlainObject(src.settings) ? src.settings : {};
  const settings = {
    dailyNewLimit: Math.round(clamp(rawSettings.dailyNewLimit, 1, 40, 8)),
    focusCategory: String(rawSettings.focusCategory || 'all').trim().slice(0, 32) || 'all'
  };

  const rawCards = isPlainObject(src.cards) ? src.cards : {};
  const cards = {};
  for (const [id, c] of Object.entries(rawCards)) {
    const cleanId = String(id || '').trim().slice(0, 64);
    if (!cleanId || !isPlainObject(c)) continue;
    cards[cleanId] = {
      reps: Math.round(clamp(c.reps, 0, 10000, 0)),
      interval: Number(clamp(c.interval, 0, 3650, 0).toFixed(2)),
      ease: Number(clamp(c.ease, 1.3, 3.5, 2.5).toFixed(3)),
      lapses: Math.round(clamp(c.lapses, 0, 10000, 0)),
      state: ['new', 'learning', 'review', 'relearning'].includes(c.state) ? c.state : 'review',
      dueAt: Number.isFinite(Number(c.dueAt)) ? Number(c.dueAt) : 0,
      lastRatedAt: Number.isFinite(Number(c.lastRatedAt)) ? Number(c.lastRatedAt) : 0
    };
  }

  const rawEdits = isPlainObject(src.edits) ? src.edits : {};
  const edits = {};
  for (const [id, e] of Object.entries(rawEdits)) {
    const cleanId = String(id || '').trim().slice(0, 64);
    if (!cleanId || !isPlainObject(e)) continue;
    const q = String(e.q || '').trim().slice(0, 600);
    const a = String(e.a || '').trim().slice(0, 1400);
    const hint = String(e.hint || '').trim().slice(0, 400);
    if (!q && !a && !hint) continue;
    edits[cleanId] = { q, a, hint };
  }

  const suspended = Array.isArray(src.suspended)
    ? [...new Set(src.suspended.map((x) => String(x || '').trim().slice(0, 64)).filter(Boolean))].slice(0, 800)
    : [];

  const customCards = Array.isArray(src.customCards)
    ? src.customCards
        .filter((c) => isPlainObject(c) && String(c.q || '').trim() && String(c.a || '').trim())
        .slice(0, MAX_CUSTOM_CARDS)
        .map((c) => ({
          id: String(c.id || '').trim().slice(0, 64) || `custom_${Date.now()}`,
          category: String(c.category || 'custom').trim().slice(0, 32) || 'custom',
          q: String(c.q || '').trim().slice(0, 600),
          a: String(c.a || '').trim().slice(0, 1400),
          hint: String(c.hint || '').trim().slice(0, 400)
        }))
    : [];

  const rawDaily = trimDayMap(src.dailyLogs, MAX_DAILY_LOGS);
  const dailyLogs = {};
  for (const [dayKey, entry] of Object.entries(rawDaily)) {
    if (!isPlainObject(entry)) continue;
    dailyLogs[dayKey] = {
      reviewed: Math.round(clamp(entry.reviewed, 0, 2000, 0)),
      newLearned: Math.round(clamp(entry.newLearned, 0, 500, 0)),
      earDrills: Math.round(clamp(entry.earDrills, 0, 1000, 0)),
      earCorrect: Math.round(clamp(entry.earCorrect, 0, 1000, 0)),
      listeningCount: Math.round(clamp(entry.listeningCount, 0, 200, 0)),
      lesson: String(entry.lesson || '').slice(0, 800)
    };
  }

  const listeningLog = Array.isArray(src.listeningLog)
    ? src.listeningLog
        .filter((item) => isPlainObject(item) && String(item.track || '').trim())
        .slice(0, MAX_LISTENING_LOG)
        .map((item) => ({
          id: String(item.id || '').trim().slice(0, 64) || `listen_${Date.now()}`,
          track: String(item.track || '').trim().slice(0, 140),
          artist: String(item.artist || '').trim().slice(0, 120),
          bpm: String(item.bpm || '').trim().slice(0, 24),
          keyGuess: String(item.keyGuess || '').trim().slice(0, 40),
          modeGuess: String(item.modeGuess || '').trim().slice(0, 40),
          genre: String(item.genre || '').trim().slice(0, 60),
          notes: String(item.notes || '').trim().slice(0, 800),
          createdAt: String(item.createdAt || new Date().toISOString()).slice(0, 40)
        }))
    : [];

  const rawThawra = isPlainObject(src.thawra) ? src.thawra : {};
  const rawPalettes = isPlainObject(rawThawra.paletteNotes) ? rawThawra.paletteNotes : {};
  const rawProject = isPlainObject(rawThawra.projectNotes) ? rawThawra.projectNotes : {};
  const thawra = {
    paletteNotes: {
      pigeon_dark: String(rawPalettes.pigeon_dark || '').slice(0, 2000),
      opium_float: String(rawPalettes.opium_float || '').slice(0, 2000),
      parker_room: String(rawPalettes.parker_room || '').slice(0, 2000)
    },
    projectNotes: {
      thawra: String(rawProject.thawra || '').slice(0, 4000)
    }
  };

  const rawEarStats = isPlainObject(src.earStats) ? src.earStats : {};
  const earStats = {};
  for (const [id, st] of Object.entries(rawEarStats)) {
    const cleanId = String(id || '').trim().slice(0, 48);
    if (!cleanId || !isPlainObject(st)) continue;
    earStats[cleanId] = {
      seen: Math.round(clamp(st.seen, 0, 10000, 0)),
      right: Math.round(clamp(st.right, 0, 10000, 0))
    };
  }

  const rawDojoProgress = isPlainObject(src.dojoProgress) ? src.dojoProgress : {};
  const dojoProgress = {};
  for (const [stepId, entry] of Object.entries(rawDojoProgress).slice(0, 40)) {
    const cleanId = String(stepId || '').trim().slice(0, 48);
    if (!cleanId || !isPlainObject(entry)) continue;
    const recent = Array.isArray(entry.recent)
      ? entry.recent.map((x) => (Number(x) ? 1 : 0)).slice(-10)
      : [];
    dojoProgress[cleanId] = { recent };
  }

  return {
    settings,
    cards,
    edits,
    suspended,
    customCards,
    dailyLogs,
    earStats,
    dojoProgress,
    listeningLog,
    thawra,
    updatedAt: src.updatedAt || base.updatedAt || null
  };
}

function isMissingTableError(err) {
  const msg = String(err?.message || err || '');
  return /axis_rituals_state|42P01|does not exist|relation/i.test(msg);
}

export async function fetchMusicStudyState() {
  const todayKey = currentAxisDayKey();
  try {
    const rows = await supabaseRequest(
      `axis_rituals_state?id=eq.${encodeURIComponent(MUSIC_ROW_ID)}&select=id,payload,updated_at&limit=1`
    );
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row || !row.payload) {
      return {
        state: defaultMusicStudyState(),
        todayKey,
        persisted: false
      };
    }
    return {
      state: sanitizeMusicStudyState({ ...row.payload, updatedAt: row.updated_at || row.payload.updatedAt }),
      todayKey,
      persisted: true
    };
  } catch (err) {
    if (isMissingTableError(err)) {
      return {
        state: defaultMusicStudyState(),
        todayKey,
        persisted: false,
        needsMigration: true
      };
    }
    throw err;
  }
}

export async function saveMusicStudyState(nextPayload = {}) {
  const todayKey = currentAxisDayKey();
  const clean = sanitizeMusicStudyState({ ...nextPayload, updatedAt: new Date().toISOString() });
  const headers = supabaseHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' });
  try {
    const rows = await supabaseRequest('axis_rituals_state?on_conflict=id', {
      method: 'POST',
      headers,
      body: {
        id: MUSIC_ROW_ID,
        payload: clean,
        updated_at: clean.updatedAt
      }
    });
    const saved = Array.isArray(rows) ? rows[0] : rows;
    return {
      state: sanitizeMusicStudyState({ ...(saved?.payload || clean), updatedAt: saved?.updated_at || clean.updatedAt }),
      todayKey,
      persisted: true
    };
  } catch (err) {
    if (isMissingTableError(err)) {
      return {
        state: clean,
        todayKey,
        persisted: false,
        needsMigration: true
      };
    }
    throw err;
  }
}
