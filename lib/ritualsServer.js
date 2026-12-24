import { currentAxisDayKey } from './coreDataServer.js';
import { supabaseHeaders, supabaseRequest } from './supabaseServer.js';

const RITUALS_ROW_ID = 'axis_rituals';
const MAX_HISTORY_DAYS = 90;

export function defaultRitualsState(todayKey = currentAxisDayKey()) {
  return {
    dayMode: 'A',
    bodyWorkDays: {},
    neck: {
      level: 1,
      days: {}
    },
    face: {
      product: 'Acretin 0.025%',
      startDate: todayKey,
      azelaicActive: false,
      days: {}
    },
    updatedAt: null
  };
}

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function trimDayMap(mapObj, maxDays = MAX_HISTORY_DAYS) {
  if (!isPlainObject(mapObj)) return {};
  const keys = Object.keys(mapObj).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  const kept = keys.slice(-maxDays);
  const out = {};
  for (const k of kept) out[k] = mapObj[k];
  return out;
}

export function sanitizeRitualsState(raw = {}, todayKey = currentAxisDayKey()) {
  const base = defaultRitualsState(todayKey);
  const src = isPlainObject(raw) ? raw : {};

  const dayMode = String(src.dayMode || 'A').toUpperCase() === 'B' ? 'B' : 'A';

  const rawBody = isPlainObject(src.bodyWorkDays) ? src.bodyWorkDays : {};
  const cleanBody = {};
  for (const [k, v] of Object.entries(trimDayMap(rawBody))) {
    if (!isPlainObject(v)) continue;
    const doneIds = Array.isArray(v.doneIds)
      ? [...new Set(v.doneIds.map(x => String(x || '').trim()).filter(Boolean))].slice(0, 16)
      : [];
    cleanBody[k] = {
      doneIds,
      mode: String(v.mode || dayMode).toUpperCase() === 'B' ? 'B' : 'A',
      updatedAt: v.updatedAt || null
    };
  }

  const rawFace = isPlainObject(src.face) ? src.face : {};
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(rawFace.startDate || ''))
    ? String(rawFace.startDate)
    : base.face.startDate;

  const rawFaceDays = isPlainObject(rawFace.days) ? rawFace.days : {};
  const cleanFaceDays = {};
  for (const [k, v] of Object.entries(trimDayMap(rawFaceDays))) {
    if (!isPlainObject(v)) continue;
    const pmRaw = String(v.pm || '').toLowerCase();
    const pm = pmRaw === 'acretin' || pmRaw === 'rest' ? pmRaw : '';
    cleanFaceDays[k] = {
      amSpf: !!v.amSpf,
      pm,
      updatedAt: v.updatedAt || null
    };
  }

  const rawNeck = isPlainObject(src.neck) ? src.neck : {};
  const neckLevel = Math.max(1, Math.min(6, Math.round(Number(rawNeck.level || 1)) || 1));
  const rawNeckDays = isPlainObject(rawNeck.days) ? rawNeck.days : {};
  const allowedDirs = new Set(['flexion', 'extension', 'side_l', 'side_r']);
  const cleanNeckDays = {};
  for (const [k, v] of Object.entries(trimDayMap(rawNeckDays))) {
    if (!isPlainObject(v)) continue;
    const dirs = Array.isArray(v.dirs)
      ? [...new Set(v.dirs.map(x => String(x || '').trim()).filter(x => allowedDirs.has(x)))]
      : [];
    const completed = v.completed === true || dirs.length >= 4;
    if (!dirs.length && !completed) continue;
    cleanNeckDays[k] = {
      dirs,
      level: Math.max(1, Math.min(6, Math.round(Number(v.level || neckLevel)) || neckLevel)),
      sets: Math.max(1, Math.min(6, Math.round(Number(v.sets || 2)) || 2)),
      reps: Math.max(1, Math.min(40, Math.round(Number(v.reps || 12)) || 12)),
      tempo: String(v.tempo || '2-1-4').trim().slice(0, 16) || '2-1-4',
      loadKg: Math.max(0, Math.min(20, Number(Number(v.loadKg || 0).toFixed(2)))),
      completed,
      updatedAt: v.updatedAt || null
    };
  }

  return {
    dayMode,
    bodyWorkDays: cleanBody,
    neck: {
      level: neckLevel,
      days: cleanNeckDays
    },
    face: {
      product: String(rawFace.product || 'Acretin 0.025%').trim().slice(0, 60) || 'Acretin 0.025%',
      startDate,
      azelaicActive: !!rawFace.azelaicActive,
      days: cleanFaceDays
    },
    updatedAt: src.updatedAt || new Date().toISOString()
  };
}

function isMissingTableError(err) {
  const msg = String(err?.message || err || '');
  return /axis_rituals_state|42P01|does not exist|relation/i.test(msg);
}

export async function fetchRitualsState() {
  const todayKey = currentAxisDayKey();
  try {
    const rows = await supabaseRequest(
      `axis_rituals_state?id=eq.${encodeURIComponent(RITUALS_ROW_ID)}&select=id,payload,updated_at&limit=1`
    );
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row || !row.payload) {
      return {
        state: defaultRitualsState(todayKey),
        todayKey,
        persisted: false,
        needsMigration: false
      };
    }
    return {
      state: sanitizeRitualsState({ ...row.payload, updatedAt: row.updated_at || row.payload.updatedAt }, todayKey),
      todayKey,
      persisted: true,
      needsMigration: false
    };
  } catch (err) {
    if (isMissingTableError(err)) {
      return {
        state: defaultRitualsState(todayKey),
        todayKey,
        persisted: false,
        needsMigration: true
      };
    }
    throw err;
  }
}

export async function saveRitualsState(nextPayload = {}) {
  const todayKey = currentAxisDayKey();
  const clean = sanitizeRitualsState({ ...nextPayload, updatedAt: new Date().toISOString() }, todayKey);
  const headers = supabaseHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' });
  try {
    const rows = await supabaseRequest('axis_rituals_state?on_conflict=id', {
      method: 'POST',
      headers,
      body: {
        id: RITUALS_ROW_ID,
        payload: clean,
        updated_at: clean.updatedAt
      }
    });
    const saved = Array.isArray(rows) ? rows[0] : rows;
    return {
      state: sanitizeRitualsState({ ...(saved?.payload || clean), updatedAt: saved?.updated_at || clean.updatedAt }, todayKey),
      todayKey,
      persisted: true,
      needsMigration: false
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
