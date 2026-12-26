/* ------------------------------------------
   AXIS OS // music.js
   Studio Brain:
   - Spaced Repetition (SM-2) with real-life track refs
   - Real Multi-Sampled Studio Sampler (Grand Piano, Rhodes,
     Nylon Guitar, Electric Bass, Studio Drums)
   - Step-by-Step Parallel Ear Dojo (Modes, In-Key Degrees,
     Progressions, Chords) + Parallel A/B Study Desk +
     Replay-vs-Pick Feedback + Mastery Persistence
   - Rhythm & Groove Lab + Blind Pocket Quiz + Tap Tempo
   - Active Listening Deconstruction Log + Sound Palettes
   Cross-device synced via /api/coredata (music-save + sync-delta).
   ------------------------------------------ */

(function () {
  'use strict';

  const STORAGE_KEY = 'axis_music_study_v1';
  const LEGACY_THAWRA_KEY = 'axis_thawra_plan_state';
  const VIEW_KEY = 'axis_music_view_v2';
  const DAY_MS = 86400000;

  const ROOT_OPTIONS = [
    { label: 'E', midi: 52 },
    { label: 'F#', midi: 54 },
    { label: 'A', midi: 57 },
    { label: 'C', midi: 60 },
    { label: 'D', midi: 50 },
    { label: 'RAND', midi: 'random' }
  ];

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  window.axisPendingMusicMutation = false;

  // =====================================================
  // HELPERS
  // =====================================================
  function cairoDayKey(offsetDays = 0) {
    const shifted = new Date(Date.now() - 6 * 60 * 60 * 1000 + offsetDays * DAY_MS);
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Cairo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(shifted);
    } catch {
      return shifted.toISOString().slice(0, 10);
    }
  }

  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeParse(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function audio() {
    return window.axisMusicAudio;
  }

  function midiNoteName(midi) {
    if (!Number.isFinite(Number(midi))) return 'F#';
    return NOTE_NAMES[((Number(midi) % 12) + 12) % 12];
  }

  function defaultState() {
    const legacy = safeParse(LEGACY_THAWRA_KEY, null);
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
          pigeon_dark: legacy?.paletteNotes?.pigeon_dark || '',
          opium_float: legacy?.paletteNotes?.opium_float || '',
          parker_room: legacy?.paletteNotes?.parker_room || ''
        },
        projectNotes: {
          thawra: legacy?.projectNotes?.thawra || ''
        }
      },
      updatedAt: null
    };
  }

  function mergeState(base, incoming) {
    const src = incoming && typeof incoming === 'object' ? incoming : {};
    return {
      settings: {
        dailyNewLimit: Number(src.settings?.dailyNewLimit) || base.settings.dailyNewLimit || 8,
        focusCategory: String(src.settings?.focusCategory || base.settings.focusCategory || 'all')
      },
      cards: (src.cards && typeof src.cards === 'object') ? { ...src.cards } : { ...base.cards },
      edits: (src.edits && typeof src.edits === 'object') ? { ...src.edits } : { ...base.edits },
      suspended: Array.isArray(src.suspended) ? [...src.suspended] : [...base.suspended],
      customCards: Array.isArray(src.customCards) ? [...src.customCards] : [...base.customCards],
      dailyLogs: (src.dailyLogs && typeof src.dailyLogs === 'object') ? { ...src.dailyLogs } : { ...base.dailyLogs },
      earStats: (src.earStats && typeof src.earStats === 'object') ? { ...src.earStats } : { ...base.earStats },
      dojoProgress: (src.dojoProgress && typeof src.dojoProgress === 'object') ? { ...src.dojoProgress } : { ...base.dojoProgress },
      listeningLog: Array.isArray(src.listeningLog) ? [...src.listeningLog] : [...base.listeningLog],
      thawra: {
        paletteNotes: {
          pigeon_dark: src.thawra?.paletteNotes?.pigeon_dark ?? base.thawra.paletteNotes.pigeon_dark ?? '',
          opium_float: src.thawra?.paletteNotes?.opium_float ?? base.thawra.paletteNotes.opium_float ?? '',
          parker_room: src.thawra?.paletteNotes?.parker_room ?? base.thawra.paletteNotes.parker_room ?? ''
        },
        projectNotes: {
          thawra: src.thawra?.projectNotes?.thawra ?? base.thawra.projectNotes.thawra ?? ''
        }
      },
      updatedAt: src.updatedAt || base.updatedAt || null
    };
  }

  function loadLocalState() {
    const saved = safeParse(STORAGE_KEY, null);
    if (!saved) return defaultState();
    return mergeState(defaultState(), saved);
  }

  // =====================================================
  // MODULE UI STATE
  // =====================================================
  const ui = {
    view: localStorage.getItem(VIEW_KEY) || 'study', // study | lab | listen | plan
    data: loadLocalState(),
    syncMode: 'local',
    saveTimer: null,
    isEditing: false,

    // Flashcard session state
    revealed: false,
    showHint: false,
    editingCardId: null,
    addingCard: false,
    currentCardId: null,

    // Adaptive Parallel Ear Dojo state
    earMode: 'modes', // modes | degrees | progressions | chords
    dojoSubMode: 'learn', // learn | test
    activeStepByMode: {
      modes: 'm_step1',
      degrees: 'd_step1',
      progressions: 'p_step1',
      chords: 'c_step1'
    },
    parallelRoot: 54, // F#3 default (or 'random')
    degreeMinor: true,
    earQuestion: null,
    earFeedback: null,
    earPlayedOnce: false,
    previewSelectId: '',

    // Groove Lab state
    grooveQuizMode: false,
    grooveQuizTarget: null,
    grooveQuizFeedback: null,

    // Tap tempo state
    taps: [],
    tappedBpm: null
  };

  // =====================================================
  // SYNC LAYER
  // =====================================================
  function persistLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(ui.data));
    } catch {}
  }

  function scheduleServerSave() {
    ui.data.updatedAt = new Date().toISOString();
    persistLocal();
    window.axisPendingMusicMutation = true;
    if (ui.saveTimer) clearTimeout(ui.saveTimer);
    ui.saveTimer = setTimeout(() => {
      pushMusicStateToServer();
    }, 650);
  }

  async function pushMusicStateToServer() {
    try {
      const resp = await fetch('/api/coredata', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'music-save', state: ui.data })
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      if (json && json.ok && json.state) {
        ui.syncMode = json.persisted ? 'server' : 'local';
      }
    } catch {
      ui.syncMode = 'local';
    } finally {
      window.axisPendingMusicMutation = false;
      updateSyncBadge();
    }
  }

  function applyMusicServerData(payload, { silent = false } = {}) {
    if (!payload || !payload.state) return;
    if (window.axisPendingMusicMutation || ui.isEditing) return;

    const remoteTs = Date.parse(payload.state.updatedAt || '') || 0;
    const localTs = Date.parse(ui.data.updatedAt || '') || 0;

    if (remoteTs >= localTs || !localTs) {
      ui.data = mergeState(defaultState(), payload.state);
      persistLocal();
      ui.syncMode = payload.persisted ? 'server' : 'local';
      if (!silent) renderMusicView();
      else updateSyncBadge();
    }
  }

  function updateSyncBadge() {
    const el = document.getElementById('axis-music-sync-badge');
    if (el) el.textContent = ui.syncMode === 'server' ? 'SYNCED' : 'LOCAL SAFE';
  }

  function updateAudioStatusLabel() {
    const el = document.getElementById('axis-audio-status-label');
    const eng = audio();
    if (el && eng && typeof eng.getStatusLabel === 'function') {
      const label = eng.getStatusLabel();
      el.textContent = label.includes('LOADING') ? 'Loading…' : '';
      el.title = label;
    }
  }

  // =====================================================
  // DECK + SRS ENGINE
  // =====================================================
  function getAllCards() {
    const base = window.AXIS_MUSIC_DATA?.DECK || [];
    const custom = Array.isArray(ui.data.customCards) ? ui.data.customCards : [];
    const suspendedSet = new Set(ui.data.suspended || []);
    return [...base, ...custom]
      .filter((c) => !suspendedSet.has(c.id))
      .map((c) => {
        const edit = ui.data.edits?.[c.id];
        if (!edit) return c;
        return {
          ...c,
          q: edit.q || c.q,
          a: edit.a || c.a,
          hint: edit.hint ?? c.hint,
          isEdited: true
        };
      });
  }

  function getTodayLog() {
    const key = cairoDayKey(0);
    if (!ui.data.dailyLogs[key]) {
      ui.data.dailyLogs[key] = {
        reviewed: 0,
        newLearned: 0,
        earDrills: 0,
        earCorrect: 0,
        listeningCount: 0,
        lesson: ''
      };
    }
    return ui.data.dailyLogs[key];
  }

  function computeStudyStreak() {
    let streak = 0;
    for (let i = 0; i < 120; i++) {
      const key = cairoDayKey(-i);
      const log = ui.data.dailyLogs[key];
      const active = log && (log.reviewed > 0 || log.earDrills > 0 || log.listeningCount > 0);
      if (active) streak++;
      else if (i === 0) continue;
      else break;
    }
    return streak;
  }

  function getQueueStats() {
    const now = Date.now();
    const focus = ui.data.settings.focusCategory || 'all';
    const all = getAllCards().filter((c) => focus === 'all' || c.category === focus);
    const todayLog = getTodayLog();
    const newRemaining = Math.max(0, (ui.data.settings.dailyNewLimit || 8) - (todayLog.newLearned || 0));

    const learning = [];
    const due = [];
    const fresh = [];
    let mastered = 0;

    for (const card of all) {
      const st = ui.data.cards[card.id];
      if (!st) {
        fresh.push(card);
      } else {
        if (st.interval >= 14) mastered++;
        if (st.state === 'learning' || st.state === 'relearning') {
          if (st.dueAt <= now + 15 * 60 * 1000) learning.push({ card, dueAt: st.dueAt });
        } else if (st.dueAt <= now) {
          due.push({ card, dueAt: st.dueAt });
        }
      }
    }

    learning.sort((a, b) => a.dueAt - b.dueAt);
    due.sort((a, b) => a.dueAt - b.dueAt);

    const readyLearning = learning.filter((x) => x.dueAt <= now).map((x) => x.card);
    const soonLearning = learning.filter((x) => x.dueAt > now).map((x) => x.card);
    const dueCards = due.map((x) => x.card);
    const allowedNew = fresh.slice(0, newRemaining);

    const ordered = [...readyLearning, ...dueCards, ...allowedNew, ...soonLearning];

    return {
      totalInTrack: all.length,
      dueCount: dueCards.length + learning.length,
      newCount: allowedNew.length,
      unseenTotal: fresh.length,
      mastered,
      nextCard: ordered[0] || null
    };
  }

  function previewIntervalLabel(cardId, rating) {
    const st = ui.data.cards[cardId];
    if (rating === 1) return '10m';
    if (!st || st.state === 'learning' || st.state === 'relearning') {
      if (rating === 2) return '12h';
      if (rating === 3) return '1d';
      return '4d';
    }
    const ease = st.ease || 2.5;
    const prev = Math.max(1, st.interval || 1);
    let nextDays = prev;
    if (rating === 2) nextDays = Math.max(1, prev * 1.2);
    else if (rating === 3) nextDays = st.reps <= 1 ? 3 : prev * ease;
    else if (rating === 4) nextDays = Math.max(4, prev * ease * 1.3);
    if (nextDays < 1) return `${Math.round(nextDays * 24)}h`;
    if (nextDays < 30) return `${Math.round(nextDays)}d`;
    return `${(nextDays / 30).toFixed(1)}mo`;
  }

  function rateCard(cardId, rating) {
    const now = Date.now();
    const prev = ui.data.cards[cardId];
    const isFirstSeen = !prev;
    const todayLog = getTodayLog();

    let next;
    if (rating === 1) {
      next = {
        reps: 0,
        interval: 0,
        ease: Math.max(1.3, (prev?.ease || 2.5) - 0.2),
        lapses: (prev?.lapses || 0) + (prev ? 1 : 0),
        state: prev ? 'relearning' : 'learning',
        dueAt: now + 10 * 60 * 1000,
        lastRatedAt: now
      };
    } else if (!prev || prev.state === 'learning' || prev.state === 'relearning') {
      const days = rating === 2 ? 0.5 : rating === 3 ? 1 : 4;
      next = {
        reps: 1,
        interval: days,
        ease: Math.max(1.3, (prev?.ease || 2.5) + (rating === 4 ? 0.15 : rating === 2 ? -0.1 : 0)),
        lapses: prev?.lapses || 0,
        state: 'review',
        dueAt: now + days * DAY_MS,
        lastRatedAt: now
      };
    } else {
      let ease = prev.ease || 2.5;
      let interval = Math.max(1, prev.interval || 1);
      if (rating === 2) {
        ease = Math.max(1.3, ease - 0.15);
        interval = Math.max(1, interval * 1.2);
      } else if (rating === 3) {
        interval = prev.reps <= 1 ? 3 : interval * ease;
      } else if (rating === 4) {
        ease = Math.min(3.2, ease + 0.15);
        interval = Math.max(4, interval * ease * 1.3);
      }
      next = {
        reps: (prev.reps || 0) + 1,
        interval: Number(interval.toFixed(2)),
        ease: Number(ease.toFixed(3)),
        lapses: prev.lapses || 0,
        state: 'review',
        dueAt: now + interval * DAY_MS,
        lastRatedAt: now
      };
    }

    ui.data.cards[cardId] = next;
    todayLog.reviewed = (todayLog.reviewed || 0) + 1;
    if (isFirstSeen) todayLog.newLearned = (todayLog.newLearned || 0) + 1;

    ui.revealed = false;
    ui.showHint = false;
    ui.editingCardId = null;
    scheduleServerSave();
    renderMusicView();
  }

  // =====================================================
  // ADAPTIVE PARALLEL EAR DOJO ENGINE
  // =====================================================
  function getDojoBank(mode) {
    const banks = window.AXIS_MUSIC_DATA?.DOJO_BANKS || {};
    return banks[mode] || banks.modes || [];
  }

  function getDojoSteps(mode) {
    const stepsMap = window.AXIS_MUSIC_DATA?.DOJO_STEPS || {};
    return stepsMap[mode] || [];
  }

  function getActiveStep(mode = ui.earMode) {
    const steps = getDojoSteps(mode);
    if (!steps.length) return null;
    const savedId = ui.activeStepByMode[mode];
    return steps.find((s) => s.id === savedId) || steps[0];
  }

  function getNextStep(mode = ui.earMode) {
    const steps = getDojoSteps(mode);
    const active = getActiveStep(mode);
    if (!active) return null;
    const idx = steps.findIndex((s) => s.id === active.id);
    return idx >= 0 && idx < steps.length - 1 ? steps[idx + 1] : null;
  }

  function getStepItems(mode = ui.earMode, step = getActiveStep(mode)) {
    const bank = getDojoBank(mode);
    if (!step || !Array.isArray(step.ids) || !step.ids.length) return bank;
    const byId = new Map(bank.map((x) => [x.id, x]));
    return step.ids.map((id) => byId.get(id)).filter(Boolean);
  }

  function getStepMastery(stepId) {
    const rec = ui.data.dojoProgress?.[stepId]?.recent;
    const recent = Array.isArray(rec) ? rec.slice(-10) : [];
    const correct = recent.reduce((sum, x) => sum + (x ? 1 : 0), 0);
    const mastered = recent.length >= 8 && correct >= 8;
    return { recent, total: recent.length, correct, mastered };
  }

  function resolveDrillRoot() {
    if (ui.parallelRoot === 'random') {
      return 50 + Math.floor(Math.random() * 12); // D3..C#4
    }
    return Number.isFinite(Number(ui.parallelRoot)) ? Number(ui.parallelRoot) : 54;
  }

  function resolvePreviewRoot() {
    if (ui.parallelRoot === 'random') return 54; // F#3 steady preview when random drills are on
    return Number.isFinite(Number(ui.parallelRoot)) ? Number(ui.parallelRoot) : 54;
  }

  // Weighted random scoped strictly to the current step's items
  function pickAdaptiveItem(items, avoidId = null) {
    if (!items.length) return null;
    const stats = ui.data.earStats || {};
    const weighted = items.map((item) => {
      const st = stats[item.id];
      let weight = 2.0;
      if (st && st.seen > 0) {
        const acc = st.right / st.seen;
        if (acc < 0.65) weight = 4.2;
        else if (acc < 0.85) weight = 2.0;
        else weight = 0.8;
      }
      if (item.id === avoidId && items.length > 1) weight *= 0.25;
      return { item, weight };
    });

    const total = weighted.reduce((sum, x) => sum + x.weight, 0);
    let r = Math.random() * total;
    for (const entry of weighted) {
      r -= entry.weight;
      if (r <= 0) return entry.item;
    }
    return items[0];
  }

  function playItemInMode(mode, item, root, isMinor = ui.degreeMinor) {
    const eng = audio();
    if (!eng || !item) return;
    if (mode === 'degrees') {
      eng.playInKeyDegree(root, isMinor, item.semis);
    } else if (mode === 'progressions') {
      const chords = item.chords.map((c) => c.map((s) => root + s));
      eng.playProgression(chords, 1.02);
    } else if (mode === 'modes') {
      eng.playModeInContext(root, item);
    } else if (mode === 'chords') {
      eng.playChord(item.semis.map((s) => root + s), 0, 1.35, true, true);
    }
  }

  function startNewEarQuestion(autoPlay = true) {
    const step = getActiveStep(ui.earMode);
    const items = getStepItems(ui.earMode, step);
    const prevId = ui.earQuestion?.stepId === step?.id ? ui.earQuestion?.item?.id : null;
    const item = pickAdaptiveItem(items, prevId);
    const root = resolveDrillRoot();
    ui.earQuestion = {
      mode: ui.earMode,
      stepId: step ? step.id : null,
      item,
      root,
      isMinor: ui.degreeMinor,
      answered: false
    };
    ui.earFeedback = null;
    if (autoPlay) playCurrentEarQuestion();
  }

  function playCurrentEarQuestion() {
    if (!ui.earQuestion || ui.earQuestion.mode !== ui.earMode) {
      startNewEarQuestion(false);
    }
    const { mode, item, root, isMinor } = ui.earQuestion;
    playItemInMode(mode, item, root, isMinor);
  }

  function playEarCompareBaseline() {
    const eng = audio();
    if (!eng || !ui.earQuestion) return;
    const { mode, item, root } = ui.earQuestion;
    if (mode === 'modes') {
      const baseMode = item.compare === 'major'
        ? {
            semis: [0, 2, 4, 5, 7, 9, 11, 12],
            vamp: [[0, 4, 7, 11], [5, 9, 12, 16], [0, 4, 7, 11]],
            phrase: [0, 4, 5, 7, 11, 7, 4]
          }
        : {
            semis: [0, 2, 3, 5, 7, 8, 10, 12],
            vamp: [[0, 3, 7, 10], [-4, 0, 3, 7], [0, 3, 7, 10]],
            phrase: [0, 3, 5, 7, 8, 7, 3]
          };
      eng.playModeInContext(root, baseMode);
    } else if (mode === 'degrees') {
      eng.playDegreeNoteOnly(root, item.semis);
    }
  }

  function answerEarQuestion(choiceId) {
    if (!ui.earQuestion || !ui.earQuestion.item) return;
    if (ui.earQuestion.answered) return; // avoid farming mastery on double-clicks

    const item = ui.earQuestion.item;
    const step = getActiveStep(ui.earMode);
    const items = getStepItems(ui.earMode, step);
    const chosenItem = items.find((x) => x.id === choiceId) || getDojoBank(ui.earMode).find((x) => x.id === choiceId);
    const isRight = choiceId === item.id;

    ui.earQuestion.answered = true;

    const log = getTodayLog();
    log.earDrills = (log.earDrills || 0) + 1;
    if (isRight) log.earCorrect = (log.earCorrect || 0) + 1;

    if (!ui.data.earStats) ui.data.earStats = {};
    const prev = ui.data.earStats[item.id] || { seen: 0, right: 0 };
    ui.data.earStats[item.id] = {
      seen: prev.seen + 1,
      right: prev.right + (isRight ? 1 : 0)
    };

    if (step) {
      if (!ui.data.dojoProgress) ui.data.dojoProgress = {};
      const existing = Array.isArray(ui.data.dojoProgress[step.id]?.recent)
        ? [...ui.data.dojoProgress[step.id].recent]
        : [];
      existing.push(isRight ? 1 : 0);
      ui.data.dojoProgress[step.id] = { recent: existing.slice(-10) };
    }

    ui.earFeedback = {
      isRight,
      chosen: choiceId,
      chosenLabel: chosenItem ? chosenItem.label : choiceId,
      item
    };
    scheduleServerSave();
    renderMusicView();
  }

  function getWeakSpots(items) {
    const stats = ui.data.earStats || {};
    return items
      .map((item) => {
        const st = stats[item.id];
        if (!st || st.seen < 2) return null;
        const acc = Math.round((st.right / st.seen) * 100);
        return acc < 80 ? { label: item.label, acc, seen: st.seen } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.acc - b.acc)
      .slice(0, 4);
  }

  // =====================================================
  // RENDERING
  // =====================================================
  function renderHeader() {
    const tabs = [
      { id: 'study', label: 'STUDY' },
      { id: 'lab', label: 'EAR DOJO' },
      { id: 'listen', label: 'LISTEN LOG' },
      { id: 'plan', label: 'PALETTES' }
    ];
    return `
      <div class="cockpit-header">
        <div class="row flex-wrap" style="gap: 10px; align-items: center;">
          <span>MUSIC // STUDIO BRAIN</span>
          <span id="axis-music-sync-badge" class="badge badge-muted">${ui.syncMode === 'server' ? 'SYNCED' : 'LOCAL SAFE'}</span>
        </div>
        <div class="row flex-wrap" style="gap: 8px;">
          ${tabs.map((t) => `
            <button type="button" class="tactical-btn ${ui.view === t.id ? 'active' : ''}" onclick="window.axisMusic.switchView('${t.id}')">${t.label}</button>
          `).join('')}
        </div>
      </div>
    `;
  }

  function renderStudyView() {
    const stats = getQueueStats();
    const todayLog = getTodayLog();
    const streak = computeStudyStreak();
    const categories = window.AXIS_MUSIC_DATA?.CATEGORIES || [];
    const focus = ui.data.settings.focusCategory || 'all';
    const card = stats.nextCard;
    ui.currentCardId = card ? card.id : null;

    const cardBoxHtml = ui.addingCard
      ? renderAddCardForm()
      : !card
        ? renderSessionComplete(stats, todayLog)
        : ui.editingCardId === card.id
          ? renderEditCardForm(card)
          : renderActiveCard(card);

    return `
      <section class="axis-music-kpi-strip">
        <div class="axis-music-kpi">
          <div class="axis-music-kpi-label">DUE NOW</div>
          <div class="axis-music-kpi-val">${stats.dueCount}</div>
        </div>
        <div class="axis-music-kpi">
          <div class="axis-music-kpi-label">NEW LEFT</div>
          <div class="axis-music-kpi-val">${stats.newCount}</div>
        </div>
        <div class="axis-music-kpi">
          <div class="axis-music-kpi-label">DONE TODAY</div>
          <div class="axis-music-kpi-val">${todayLog.reviewed || 0}</div>
        </div>
        <div class="axis-music-kpi">
          <div class="axis-music-kpi-label">STREAK</div>
          <div class="axis-music-kpi-val">${streak}d</div>
        </div>
      </section>

      <section class="cockpit-card stack stack-sm" style="padding: 14px 18px;">
        <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 10px;">
          <div class="row flex-wrap" style="gap: 6px;">
            ${categories.map((cat) => `
              <button type="button" class="tactical-btn axis-music-pill ${focus === cat.id ? 'active' : ''}" onclick="window.axisMusic.setCategory('${cat.id}')">${cat.label}</button>
            `).join('')}
          </div>
          <div class="row" style="gap: 8px; align-items: center;">
            <label class="font-mono text-sm text-muted" style="display:flex;align-items:center;gap:6px;">
              NEW/DAY
              <select class="tactical-select" style="padding: 4px 8px; min-width: 60px;" onchange="window.axisMusic.setDailyLimit(this.value)">
                ${[5, 8, 12, 15, 20].map((n) => `<option value="${n}" ${ui.data.settings.dailyNewLimit === n ? 'selected' : ''}>${n}</option>`).join('')}
              </select>
            </label>
            <button type="button" class="tactical-btn axis-music-pill" onclick="window.axisMusic.toggleAddCard()">${ui.addingCard ? 'CLOSE' : '+ CARD'}</button>
          </div>
        </div>
      </section>

      ${cardBoxHtml}

      <section class="cockpit-card stack stack-sm">
        <div class="row" style="justify-content: space-between; align-items: center;">
          <span class="font-mono text-sm font-semibold text-accent">ONE THING THAT CLICKED TODAY</span>
          <span class="font-mono text-sm text-muted">${cairoDayKey(0)}</span>
        </div>
        <textarea class="tactical-input w-full" rows="2" placeholder="Write it in your own words — contrast, rule, or sound you just locked in..." onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)" oninput="window.axisMusic.updateTodayLesson(this.value)">${escapeHtml(todayLog.lesson || '')}</textarea>
      </section>
    `;
  }

  function renderActiveCard(card) {
    const catMeta = (window.AXIS_MUSIC_DATA?.CATEGORIES || []).find((c) => c.id === card.category);
    const hasAudio = !!card.audio;
    const stateObj = ui.data.cards[card.id];
    const badgeState = !stateObj ? 'NEW' : stateObj.state === 'review' ? `REV • ${Math.round(stateObj.interval)}d` : 'LEARNING';
    const instName = audio()?.instrument === 'rhodes' ? 'RHODES' : audio()?.instrument === 'guitar' ? 'GUITAR' : 'GRAND PIANO';

    return `
      <section class="cockpit-card axis-music-card-stage stack stack-md">
        <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 8px;">
          <div class="row flex-wrap" style="gap: 8px; align-items: center;">
            <span class="badge badge-accent">${escapeHtml(catMeta ? catMeta.label : card.category.toUpperCase())}</span>
            <span class="badge badge-muted">${badgeState}</span>
            ${card.isEdited ? `<span class="badge badge-muted">MY WORDS</span>` : ''}
          </div>
          <div class="row" style="gap: 6px;">
            <button type="button" class="tactical-btn axis-music-pill" title="Rewrite in your own words (E)" onclick="window.axisMusic.startEditCard('${card.id}')">EDIT</button>
            <button type="button" class="tactical-btn axis-music-pill" title="Suspend card (S)" onclick="window.axisMusic.suspendCard('${card.id}')">SUSPEND</button>
          </div>
        </div>

        <div class="axis-music-question">${escapeHtml(card.q)}</div>

        ${hasAudio ? `
          <div class="row flex-wrap" style="gap: 10px; align-items: center;">
            <button type="button" class="tactical-btn tactical-btn-primary" onclick="window.axisMusic.playCardAudio('${card.id}')">▶ PLAY ON ${instName} (A)</button>
            <span class="text-sm text-muted font-mono">Listen first, answer out loud, then flip.</span>
          </div>
        ` : ''}

        ${!ui.revealed ? `
          <div class="stack stack-sm">
            ${card.hint ? (ui.showHint
              ? `<div class="axis-music-hint">${escapeHtml(card.hint)}</div>`
              : `<button type="button" class="tactical-btn axis-music-pill" style="align-self: flex-start;" onclick="window.axisMusic.revealHint()">SHOW HINT</button>`
            ) : ''}
            <button type="button" class="tactical-btn tactical-btn-primary w-full axis-music-flip-btn" onclick="window.axisMusic.flipCard()">SHOW ANSWER (SPACE)</button>
          </div>
        ` : `
          <div class="divider"></div>
          <div class="axis-music-answer">${escapeHtml(card.a)}</div>
          ${card.realLife ? `
            <div class="axis-music-reallife">
              <span class="font-mono text-sm text-accent">REAL TRACKS //</span> ${escapeHtml(card.realLife)}
            </div>
          ` : ''}
          <div class="axis-music-rate-grid">
            <button type="button" class="tactical-btn axis-rate-btn rate-again" onclick="window.axisMusic.rate('${card.id}', 1)">
              <span class="rate-title">AGAIN (1)</span>
              <span class="rate-sub">${previewIntervalLabel(card.id, 1)}</span>
            </button>
            <button type="button" class="tactical-btn axis-rate-btn rate-hard" onclick="window.axisMusic.rate('${card.id}', 2)">
              <span class="rate-title">HARD (2)</span>
              <span class="rate-sub">${previewIntervalLabel(card.id, 2)}</span>
            </button>
            <button type="button" class="tactical-btn axis-rate-btn rate-good" onclick="window.axisMusic.rate('${card.id}', 3)">
              <span class="rate-title">GOOD (3)</span>
              <span class="rate-sub">${previewIntervalLabel(card.id, 3)}</span>
            </button>
            <button type="button" class="tactical-btn axis-rate-btn rate-easy" onclick="window.axisMusic.rate('${card.id}', 4)">
              <span class="rate-title">EASY (4)</span>
              <span class="rate-sub">${previewIntervalLabel(card.id, 4)}</span>
            </button>
          </div>
        `}
      </section>
    `;
  }

  function renderSessionComplete(stats, todayLog) {
    return `
      <section class="cockpit-card stack stack-md" style="text-align: center; padding: 36px 20px;">
        <div class="font-mono text-sm text-accent">QUEUE CLEAR</div>
        <div style="font-size: 1.35rem; font-weight: 700;">Today’s theory reps are done.</div>
        <div class="text-sm text-muted">
          Reviewed <strong>${todayLog.reviewed || 0}</strong> cards today • ${stats.unseenTotal} unseen left in this track.
        </div>
        <div class="row flex-wrap" style="justify-content: center; gap: 10px; margin-top: 8px;">
          <button type="button" class="tactical-btn tactical-btn-primary" onclick="window.axisMusic.switchView('lab')">GO TO EAR DOJO →</button>
          ${stats.unseenTotal > 0 ? `<button type="button" class="tactical-btn" onclick="window.axisMusic.addMoreNew(5)">+5 MORE NEW CARDS</button>` : ''}
        </div>
      </section>
    `;
  }

  function renderEditCardForm(card) {
    return `
      <section class="cockpit-card stack stack-md">
        <div class="font-mono text-sm font-semibold text-accent">REWRITE IN YOUR OWN WORDS</div>
        <form onsubmit="window.axisMusic.saveCardEdit(event, '${card.id}')" class="stack stack-sm">
          <label class="font-mono text-sm text-muted">QUESTION</label>
          <textarea id="axis-music-edit-q" class="tactical-input w-full" rows="3" onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)">${escapeHtml(card.q)}</textarea>
          <label class="font-mono text-sm text-muted">ANSWER</label>
          <textarea id="axis-music-edit-a" class="tactical-input w-full" rows="5" onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)">${escapeHtml(card.a)}</textarea>
          <label class="font-mono text-sm text-muted">HINT (OPTIONAL)</label>
          <input id="axis-music-edit-h" class="tactical-input w-full" value="${escapeHtml(card.hint || '')}" onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)">
          <div class="row" style="gap: 8px;">
            <button type="submit" class="tactical-btn tactical-btn-primary">SAVE</button>
            <button type="button" class="tactical-btn" onclick="window.axisMusic.cancelEditCard()">CANCEL</button>
          </div>
        </form>
      </section>
    `;
  }

  function renderAddCardForm() {
    const categories = (window.AXIS_MUSIC_DATA?.CATEGORIES || []).filter((c) => c.id !== 'all');
    return `
      <section class="cockpit-card stack stack-md">
        <div class="font-mono text-sm font-semibold text-accent">ADD YOUR OWN CARD</div>
        <form onsubmit="window.axisMusic.createCustomCard(event)" class="stack stack-sm">
          <select id="axis-music-new-cat" class="tactical-select">
            ${categories.map((c) => `<option value="${c.id}">${c.label}</option>`).join('')}
          </select>
          <textarea id="axis-music-new-q" class="tactical-input w-full" rows="2" placeholder="Question / rule / contrast..." required onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)"></textarea>
          <textarea id="axis-music-new-a" class="tactical-input w-full" rows="4" placeholder="Answer in your own words..." required onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)"></textarea>
          <input id="axis-music-new-h" class="tactical-input w-full" placeholder="Hint (optional)" onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)">
          <div class="row" style="gap: 8px;">
            <button type="submit" class="tactical-btn tactical-btn-primary">ADD TO DECK</button>
            <button type="button" class="tactical-btn" onclick="window.axisMusic.toggleAddCard()">CANCEL</button>
          </div>
        </form>
      </section>
    `;
  }

  function renderLabView() {
    const eng = audio();
    const steps = getDojoSteps(ui.earMode);
    const activeStep = getActiveStep(ui.earMode);
    const stepIdx = activeStep ? steps.findIndex((s) => s.id === activeStep.id) : 0;
    const nextStep = getNextStep(ui.earMode);
    const stepItems = getStepItems(ui.earMode, activeStep);
    const mastery = activeStep ? getStepMastery(activeStep.id) : { recent: [], total: 0, correct: 0, mastered: false };

    if (!ui.earQuestion || ui.earQuestion.mode !== ui.earMode || (activeStep && ui.earQuestion.stepId !== activeStep.id)) {
      startNewEarQuestion(false);
    }

    const todayLog = getTodayLog();
    const acc = todayLog.earDrills ? Math.round((todayLog.earCorrect / todayLog.earDrills) * 100) : 0;

    const previewRoot = resolvePreviewRoot();
    const previewRootLabel = midiNoteName(previewRoot);
    const keyPillLabel = ui.parallelRoot === 'random' ? 'Random' : previewRootLabel;
    const statusLabel = eng && typeof eng.getStatusLabel === 'function' ? eng.getStatusLabel() : 'Yamaha Grand Piano';

    const grooves = window.AXIS_MUSIC_DATA?.GROOVES || [];
    const activeGroove = grooves.find((g) => g.id === eng?.grooveId) || grooves[0];

    const pianoKeys = [
      { label: 'C', midi: 60, black: false },
      { label: 'C#', midi: 61, black: true },
      { label: 'D', midi: 62, black: false },
      { label: 'D#', midi: 63, black: true },
      { label: 'E', midi: 64, black: false },
      { label: 'F', midi: 65, black: false },
      { label: 'F#', midi: 66, black: true },
      { label: 'G', midi: 67, black: false },
      { label: 'G#', midi: 68, black: true },
      { label: 'A', midi: 69, black: false },
      { label: 'A#', midi: 70, black: true },
      { label: 'B', midi: 71, black: false },
      { label: 'C5', midi: 72, black: false }
    ];

    const selectedPreviewId = stepItems.some((x) => x.id === ui.previewSelectId)
      ? ui.previewSelectId
      : (stepItems[0]?.id || '');

    const shortLabel = (label) => String(label || '').split('(')[0].trim();

    return `
      <section class="grid grid-cols-1 md-grid-cols-2" style="gap: 20px; align-items: start;">
        <div class="cockpit-card stack stack-md">
          <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 10px;">
            <div class="row" style="gap: 10px; align-items: center;">
              <span class="font-mono text-base font-semibold text-accent">EAR DOJO</span>
              <span class="font-mono text-sm text-muted">${todayLog.earCorrect || 0}/${todayLog.earDrills || 0} (${acc}%)</span>
            </div>
            <div class="row" style="gap: 8px; align-items: center;">
              <span id="axis-audio-status-label" class="axis-audio-dot-label" title="${escapeHtml(statusLabel)}">${statusLabel.includes('LOADING') ? 'Loading…' : ''}</span>
              <select class="tactical-select" style="padding: 4px 10px; min-width: 112px; font-size: 0.72rem;" aria-label="Instrument" onchange="window.axisMusic.setTimbre(this.value)">
                <option value="piano" ${eng?.instrument === 'piano' ? 'selected' : ''}>Piano</option>
                <option value="rhodes" ${eng?.instrument === 'rhodes' ? 'selected' : ''}>Rhodes</option>
                <option value="guitar" ${eng?.instrument === 'guitar' ? 'selected' : ''}>Guitar</option>
              </select>
            </div>
          </div>

          <div class="row flex-wrap" style="gap: 6px;">
            ${[
              { id: 'modes', label: 'Modes' },
              { id: 'degrees', label: 'Degrees' },
              { id: 'progressions', label: 'Progressions' },
              { id: 'chords', label: 'Chords' }
            ].map((m) => `
              <button type="button" class="tactical-btn axis-music-pill ${ui.earMode === m.id ? 'active' : ''}" onclick="window.axisMusic.setEarMode('${m.id}')">${m.label}</button>
            `).join('')}
          </div>

          ${activeStep ? `
            <div class="stack stack-sm">
              <div class="axis-stepper-row">
                <div class="row" style="gap: 8px; align-items: center; min-width: 0;">
                  <button type="button" class="axis-step-nav" ${stepIdx <= 0 ? 'disabled' : ''} onclick="window.axisMusic.stepDojo(-1)" aria-label="Previous step">‹</button>
                  <div style="font-weight: 700; font-size: 0.98rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                    Step ${activeStep.step}/${steps.length}: ${escapeHtml(activeStep.title)}${mastery.mastered ? ' ✓' : ''}
                  </div>
                  <button type="button" class="axis-step-nav" ${stepIdx >= steps.length - 1 ? 'disabled' : ''} onclick="window.axisMusic.stepDojo(1)" aria-label="Next step">›</button>
                </div>
                <div class="row" style="gap: 8px; align-items: center;">
                  <button type="button" class="axis-step-chip" onclick="window.axisMusic.cycleParallelRoot()" title="Change root key">Key: ${keyPillLabel}</button>
                  <span class="font-mono text-sm text-muted">${mastery.correct}/10</span>
                </div>
              </div>
              <div class="axis-mastery-bar">
                <div class="axis-mastery-fill" style="width: ${Math.min(100, Math.round((mastery.correct / 10) * 100))}%;"></div>
              </div>
            </div>
          ` : ''}

          <div class="axis-segmented" role="tablist" aria-label="Mode">
            <button type="button" class="axis-seg-btn ${ui.dojoSubMode === 'learn' ? 'is-active' : ''}" onclick="window.axisMusic.setDojoSubMode('learn')">Learn</button>
            <button type="button" class="axis-seg-btn ${ui.dojoSubMode === 'test' ? 'is-active' : ''}" onclick="window.axisMusic.setDojoSubMode('test')">Test</button>
          </div>

          ${ui.dojoSubMode === 'learn' ? `
            <div class="stack stack-md">
              ${activeStep ? `<div class="text-sm text-muted" style="line-height: 1.5;">${escapeHtml(activeStep.focus)}</div>` : ''}

              ${stepItems.length <= 4 ? `
                <div class="axis-ab-row">
                  ${stepItems.map((it) => `
                    <button type="button" class="tactical-btn axis-dojo-preview-btn" onclick="window.axisMusic.previewEarItem('${it.id}')">▶ ${escapeHtml(shortLabel(it.label))}</button>
                  `).join('')}
                </div>
              ` : `
                <div class="row flex-wrap" style="gap: 8px; align-items: center;">
                  <select class="tactical-select flex-1" onchange="window.axisMusic.setPreviewSelect(this.value)">
                    ${stepItems.map((it) => `<option value="${it.id}" ${it.id === selectedPreviewId ? 'selected' : ''}>${previewRootLabel} ${escapeHtml(it.label)}</option>`).join('')}
                  </select>
                  <button type="button" class="tactical-btn axis-music-pill" onclick="window.axisMusic.previewEarItem('${selectedPreviewId}')">▶ Listen</button>
                </div>
              `}

              ${activeStep && activeStep.diff ? `
                <button type="button" class="tactical-btn w-full" style="justify-content: center; border-color: var(--hud-violet); color: var(--hud-violet);" onclick="window.axisMusic.playStepDiff()">
                  ▶ Hear the 1-note difference (${escapeHtml(activeStep.diff.labelA)} vs ${escapeHtml(activeStep.diff.labelB)})
                </button>
              ` : ''}

              <button type="button" class="tactical-btn tactical-btn-primary axis-dojo-play-btn w-full" onclick="window.axisMusic.setDojoSubMode('test')">
                Start Test →
              </button>
            </div>
          ` : `
            <div class="stack stack-md">
              <div class="row" style="gap: 8px; align-items: center;">
                <button type="button" class="tactical-btn tactical-btn-primary axis-dojo-play-btn flex-1" onclick="window.axisMusic.playEar()">
                  ${ui.earPlayedOnce ? '▶ Play Again' : '▶ Play'}
                </button>
                ${ui.earMode === 'degrees' ? `
                  <button type="button" class="tactical-btn axis-music-pill" style="height: 46px;" onclick="window.axisMusic.toggleDegreeKey()">${ui.degreeMinor ? 'Minor' : 'Major'}</button>
                ` : ''}
              </div>

              <div class="axis-ear-grid">
                ${stepItems.map((opt) => {
                  let cls = '';
                  if (ui.earFeedback) {
                    if (opt.id === ui.earQuestion.item.id) cls = 'is-correct';
                    else if (opt.id === ui.earFeedback.chosen && !ui.earFeedback.isRight) cls = 'is-wrong';
                  }
                  return `<button type="button" class="tactical-btn axis-ear-opt ${cls}" onclick="window.axisMusic.answerEar('${opt.id}')">${escapeHtml(opt.label)}</button>`;
                }).join('')}
              </div>

              ${ui.earFeedback ? `
                <div class="axis-music-feedback ${ui.earFeedback.isRight ? 'is-ok' : 'is-bad'} stack stack-sm">
                  <div>${ui.earFeedback.isRight ? 'Correct — ' : 'It was '}<strong>${escapeHtml(ui.earFeedback.item.label)}</strong></div>
                  ${ui.earFeedback.item.tip ? `<div class="text-sm" style="color:var(--text-main); opacity:0.9;">${escapeHtml(ui.earFeedback.item.tip)}</div>` : ''}
                  ${ui.earFeedback.item.realLife ? `<div class="text-sm" style="color:var(--text-muted);">Tracks: ${escapeHtml(ui.earFeedback.item.realLife)}</div>` : ''}
                  ${!ui.earFeedback.isRight ? `
                    <div class="row flex-wrap" style="gap: 8px; margin-top: 2px;">
                      <button type="button" class="tactical-btn axis-music-pill" style="border-color: var(--hud-optimal); color: var(--hud-optimal);" onclick="window.axisMusic.replayEarItem('${ui.earFeedback.item.id}')">▶ Hear correct</button>
                      <button type="button" class="tactical-btn axis-music-pill" style="border-color: var(--hud-critical); color: var(--hud-critical);" onclick="window.axisMusic.replayEarItem('${ui.earFeedback.chosen}')">▶ Hear what I picked</button>
                    </div>
                  ` : ''}
                </div>

                <div class="stack stack-sm">
                  <button type="button" class="tactical-btn tactical-btn-primary w-full" style="justify-content: center;" onclick="window.axisMusic.nextEar()">Next →</button>
                  ${mastery.mastered && nextStep ? `
                    <button type="button" class="tactical-btn w-full" style="justify-content: center; border-color: var(--hud-optimal); color: var(--hud-optimal);" onclick="window.axisMusic.setDojoStep('${nextStep.id}')">
                      Next Step: ${escapeHtml(nextStep.title)} →
                    </button>
                  ` : ''}
                </div>
              ` : ''}
            </div>
          `}
        </div>

        <div class="cockpit-card stack stack-md">
          <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 8px;">
            <span class="font-mono text-base font-semibold text-cyan">RHYTHM & POCKET LAB</span>
            <div class="row" style="gap: 6px;">
              <button type="button" class="tactical-btn axis-music-pill ${!ui.grooveQuizMode ? 'active' : ''}" onclick="window.axisMusic.setGrooveQuiz(false)">EXPLORE</button>
              <button type="button" class="tactical-btn axis-music-pill ${ui.grooveQuizMode ? 'active' : ''}" onclick="window.axisMusic.setGrooveQuiz(true)">BLIND QUIZ</button>
            </div>
          </div>

          ${!ui.grooveQuizMode ? `
            <div class="row flex-wrap" style="gap: 8px; align-items: center;">
              <select class="tactical-select flex-1" onchange="window.axisMusic.selectGroove(this.value)">
                ${grooves.map((g) => `<option value="${g.id}" ${g.id === activeGroove.id ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
              </select>
              <button type="button" class="tactical-btn ${eng?.groovePlaying ? 'active' : 'tactical-btn-primary'}" onclick="window.axisMusic.toggleGroove()">
                ${eng?.groovePlaying ? '■ STOP' : '▶ PLAY'}
              </button>
            </div>

            <div class="text-sm text-muted" style="line-height: 1.55;">
              <strong style="color: var(--text-main);">${escapeHtml(activeGroove.tag)}</strong><br/>
              ${escapeHtml(activeGroove.explain)}
            </div>
            ${activeGroove.examples ? `
              <div class="axis-music-reallife">
                <span class="font-mono text-sm text-accent">HEAR IT IN //</span> ${escapeHtml(activeGroove.examples)}
              </div>
            ` : ''}

            <div class="row flex-wrap" style="gap: 14px; align-items: center;">
              <label class="font-mono text-sm text-muted" style="flex:1; min-width:120px;">
                BPM: <strong style="color:var(--text-main);">${eng?.grooveBpm || 140}</strong>
                <input type="range" min="65" max="175" value="${eng?.grooveBpm || 140}" style="width:100%;" oninput="window.axisMusic.setGrooveBpm(this.value)">
              </label>
              <label class="font-mono text-sm text-muted" style="flex:1; min-width:120px;">
                SWING: <strong style="color:var(--text-main);">${Math.round(50 + (eng?.grooveSwing || 0) * 50)}%</strong>
                <input type="range" min="0" max="32" value="${Math.round((eng?.grooveSwing || 0) * 100)}" style="width:100%;" oninput="window.axisMusic.setGrooveSwing(this.value)">
              </label>
            </div>

            <div class="axis-groove-grid">
              ${['HAT', 'SNR', 'KCK'].map((label, rIdx) => {
                const arr = rIdx === 0 ? activeGroove.hat : rIdx === 1 ? activeGroove.snare : activeGroove.kick;
                return `
                  <div class="axis-groove-row">
                    <span class="axis-groove-lbl">${label}</span>
                    ${arr.map((on, sIdx) => `<span class="axis-groove-step ${on === 1 ? 'is-on' : on === 2 ? 'is-ghost' : ''} ${sIdx % 4 === 0 ? 'is-beat' : ''}" data-step="${sIdx}"></span>`).join('')}
                  </div>
                `;
              }).join('')}
            </div>
          ` : `
            <div class="text-sm text-muted">Listen to the sampled studio drum pattern and identify the genre/pocket by snare placement, swing, and hat grid.</div>
            <div class="row flex-wrap" style="gap: 8px;">
              <button type="button" class="tactical-btn tactical-btn-primary" onclick="window.axisMusic.playBlindGroove()">${eng?.groovePlaying ? '■ STOP' : '▶ PLAY BLIND GROOVE'}</button>
              <button type="button" class="tactical-btn" onclick="window.axisMusic.nextBlindGroove()">NEW GROOVE →</button>
            </div>
            ${ui.grooveQuizFeedback ? `
              <div class="axis-music-feedback ${ui.grooveQuizFeedback.isRight ? 'is-ok' : 'is-bad'} stack stack-sm">
                <div>${ui.grooveQuizFeedback.isRight ? 'LOCKED IN — ' : 'MISSED — '}<strong>${escapeHtml(ui.grooveQuizFeedback.target.name)}</strong></div>
                <div class="text-sm" style="color:var(--text-main);">${escapeHtml(ui.grooveQuizFeedback.target.explain)}</div>
                <div class="text-sm" style="color:var(--text-muted);">HEAR IT IN: ${escapeHtml(ui.grooveQuizFeedback.target.examples)}</div>
              </div>
            ` : ''}
            <div class="axis-ear-grid">
              ${grooves.map((g) => {
                let cls = '';
                if (ui.grooveQuizFeedback) {
                  if (g.id === ui.grooveQuizFeedback.target.id) cls = 'is-correct';
                  else if (g.id === ui.grooveQuizFeedback.chosen && !ui.grooveQuizFeedback.isRight) cls = 'is-wrong';
                }
                return `<button type="button" class="tactical-btn axis-ear-opt ${cls}" onclick="window.axisMusic.answerBlindGroove('${g.id}')">${escapeHtml(g.name)}</button>`;
              }).join('')}
            </div>
          `}

          <div class="divider"></div>

          <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 10px;">
            <div>
              <div class="font-mono text-sm font-semibold">TAP TEMPO (CLOCK ANY SONG)</div>
              <div class="text-sm text-muted">${ui.tappedBpm ? `${ui.tappedBpm} BPM (half-time: ${Math.round(ui.tappedBpm / 2)} / double: ${ui.tappedBpm * 2})` : 'Tap along to any track on your phone'}</div>
            </div>
            <button type="button" class="tactical-btn" onclick="window.axisMusic.tapTempo()">TAP</button>
          </div>
        </div>
      </section>

      <section class="cockpit-card stack stack-sm">
        <div class="row flex-wrap" style="justify-content: space-between; align-items: center;">
          <span class="font-mono text-sm font-semibold text-accent">KEY-FINDER POCKET KEYS</span>
          <span class="text-sm text-muted">Hum a song’s home note → tap to match tonic → test +3 (b3) vs +4 (3).</span>
        </div>
        <div class="axis-pocket-keys">
          ${pianoKeys.map((k) => `
            <button type="button" class="axis-pocket-key ${k.black ? 'is-black' : ''}" onclick="window.axisMusic.playPocketNote(${k.midi})">${k.label}</button>
          `).join('')}
        </div>
      </section>
    `;
  }

  function renderListenLogView() {
    const items = ui.data.listeningLog || [];
    return `
      <section class="grid grid-cols-1 md-grid-cols-2" style="gap: 20px; align-items: start;">
        <div class="cockpit-card stack stack-md">
          <div class="font-mono text-base font-semibold text-accent">DECONSTRUCT A TRACK (NO FL NEEDED)</div>
          <div class="text-sm text-muted">Turn passive listening into ear training. 3 minutes per song: tap BPM, hum the root on the Grand Piano keys, name the groove, write ONE thing that makes it hit.</div>
          <form onsubmit="window.axisMusic.addListeningEntry(event)" class="stack stack-sm">
            <input id="axis-listen-track" class="tactical-input w-full" placeholder="Track name" required onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)">
            <input id="axis-listen-artist" class="tactical-input w-full" placeholder="Artist (e.g. MOND, Lucki, Tame Impala)" onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)">
            <div class="grid grid-cols-2" style="gap: 8px;">
              <input id="axis-listen-bpm" class="tactical-input w-full" placeholder="BPM (e.g. 142)" value="${ui.tappedBpm || ''}" onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)">
              <input id="axis-listen-key" class="tactical-input w-full" placeholder="Key / Mode (e.g. F# Dorian)" onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)">
            </div>
            <input id="axis-listen-genre" class="tactical-input w-full" placeholder="Genre / Drum pocket (e.g. Dark Trap half-time)" onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)">
            <textarea id="axis-listen-notes" class="tactical-input w-full" rows="3" placeholder="What makes it hit? (chords, bass movement, drum swing, arrangement drop...)" onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)"></textarea>
            <button type="submit" class="tactical-btn tactical-btn-primary w-full" style="justify-content:center;">SAVE DECONSTRUCTION</button>
          </form>
        </div>

        <div class="cockpit-card stack stack-md">
          <div class="row" style="justify-content: space-between; align-items: center;">
            <span class="font-mono text-base font-semibold text-main">REFERENCE VAULT</span>
            <span class="font-mono text-sm text-muted">${items.length} TRACKS</span>
          </div>
          <div class="stack stack-sm">
            ${!items.length
              ? `<div class="text-sm text-muted font-mono" style="padding: 14px; background: var(--surface-soft); border-radius: 12px;">No tracks logged yet. Pick one song you love today and break it down.</div>`
              : items.slice(0, 30).map((it) => `
                <div class="list-item" style="align-items: flex-start; gap: 10px;">
                  <div class="flex-1" style="min-width: 0;">
                    <div class="row flex-wrap" style="gap: 6px; margin-bottom: 4px;">
                      <strong>${escapeHtml(it.track)}</strong>
                      ${it.artist ? `<span class="text-sm text-muted">— ${escapeHtml(it.artist)}</span>` : ''}
                    </div>
                    <div class="row flex-wrap" style="gap: 6px; margin-bottom: 6px;">
                      ${it.bpm ? `<span class="badge badge-muted">${escapeHtml(it.bpm)} BPM</span>` : ''}
                      ${it.keyGuess ? `<span class="badge badge-accent">${escapeHtml(it.keyGuess)}</span>` : ''}
                      ${it.genre ? `<span class="badge badge-muted">${escapeHtml(it.genre)}</span>` : ''}
                    </div>
                    ${it.notes ? `<div class="text-sm" style="color:var(--text-main); line-height:1.5; white-space:pre-wrap;">${escapeHtml(it.notes)}</div>` : ''}
                  </div>
                  <button type="button" class="tactical-btn axis-music-pill" style="color: var(--hud-critical);" onclick="window.axisMusic.deleteListeningEntry('${it.id}')">DEL</button>
                </div>
              `).join('')
            }
          </div>
        </div>
      </section>
    `;
  }

  function renderPlanView() {
    const palettes = window.AXIS_MUSIC_DATA?.PALETTES || [];
    return `
      <section class="cockpit-card stack stack-md">
        <div class="row flex-wrap" style="justify-content: space-between; align-items: center;">
          <span class="font-mono text-base font-semibold text-cyan">SOUND PALETTES (REAL STUDIO SAMPLES)</span>
          <span class="font-mono text-sm text-muted">SYNCED ACROSS DEVICES</span>
        </div>
        <div class="grid grid-cols-1 md-grid-cols-3" style="gap: 16px;">
          ${palettes.map((p) => `
            <div class="cockpit-card-flat stack stack-sm" style="padding: 16px;">
              <div class="row" style="justify-content: space-between; align-items: center;">
                <div class="font-mono font-semibold">${escapeHtml(p.name)}</div>
                <span class="badge badge-accent">${escapeHtml(p.keyLabel)}</span>
              </div>
              <div class="text-sm text-muted">${escapeHtml(p.bpm)}</div>
              <div class="text-sm text-muted" style="line-height:1.45;">Ref: ${escapeHtml(p.ref)}</div>
              <div class="font-mono text-sm" style="color: var(--text-main); line-height: 1.6;">
                <div><strong>Notes:</strong> ${escapeHtml(p.notes)}</div>
                <div><strong>Rule:</strong> ${escapeHtml(p.signature)}</div>
                <div><strong>Parent:</strong> ${escapeHtml(p.parentMajor)}</div>
                <div><strong>Chords:</strong> ${escapeHtml(p.coreChords)}</div>
              </div>
              <div class="row" style="gap: 8px;">
                <button type="button" class="tactical-btn axis-music-pill" onclick="window.axisMusic.playPaletteScale('${p.id}')">▶ SCALE</button>
                <button type="button" class="tactical-btn axis-music-pill" onclick="window.axisMusic.playPaletteVamp('${p.id}')">▶ VAMP</button>
              </div>
              <textarea class="tactical-input w-full" rows="4" placeholder="Palette notes..." onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)" oninput="window.axisMusic.updatePaletteNote('${p.id}', this.value)">${escapeHtml(ui.data.thawra?.paletteNotes?.[p.id] || '')}</textarea>
            </div>
          `).join('')}
        </div>
      </section>

      <section class="grid grid-cols-1 md-grid-cols-2" style="gap: 20px;">
        <div class="cockpit-card stack stack-md">
          <div class="font-mono text-base font-semibold text-accent">PRE-HEADPHONES STUDY PROTOCOL</div>
          <div class="stack stack-sm text-sm" style="line-height: 1.7; color: var(--text-main);">
            <div><strong>1. Daily SRS (10 min):</strong> Clear due cards + 8 new cards on phone or PC. Answer out loud. Rewrite stiff cards in your own words.</div>
            <div><strong>2. Parallel Ear Dojo (8 min):</strong> Start at <em>Step 1 (Major vs. Minor)</em> on a fixed root. Use the <em>Parallel A/B Desk</em> to hear the exact 1-note difference before drilling. Advance only when you hit 8/10.</div>
            <div><strong>3. Blind Groove + 1 Track (4 min):</strong> 3 sampled blind groove IDs, then break down 1 real song you listen to in <em>Listen Log</em>.</div>
          </div>
        </div>

        <div class="cockpit-card stack stack-md">
          <div class="font-mono text-base font-semibold text-main">THAWRA PROJECT NOTES</div>
          <textarea class="tactical-input w-full" rows="8" placeholder="Ideas, release notes, IG strategy, visuals..." onfocus="window.axisMusic.setEditing(true)" onblur="window.axisMusic.setEditing(false)" oninput="window.axisMusic.updateProjectNotes(this.value)">${escapeHtml(ui.data.thawra?.projectNotes?.thawra || '')}</textarea>
        </div>
      </section>
    `;
  }

  function renderMusicView() {
    const container = document.getElementById('module-music');
    if (!container) return;

    let body = '';
    if (ui.view === 'study') body = renderStudyView();
    else if (ui.view === 'lab') body = renderLabView();
    else if (ui.view === 'listen') body = renderListenLogView();
    else body = renderPlanView();

    container.innerHTML = `${renderHeader()}${body}`;
  }

  // =====================================================
  // KEYBOARD SHORTCUTS
  // =====================================================
  function handleKeydown(e) {
    const musicPage = document.getElementById('module-music');
    if (!musicPage || !musicPage.classList.contains('active')) return;
    if (ui.view !== 'study' || ui.isEditing || ui.addingCard || ui.editingCardId) return;
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!ui.currentCardId) return;

    if (e.code === 'Space') {
      e.preventDefault();
      if (!ui.revealed) {
        ui.revealed = true;
        renderMusicView();
      } else {
        rateCard(ui.currentCardId, 3);
      }
    } else if (e.key === 'a' || e.key === 'A') {
      window.axisMusic.playCardAudio(ui.currentCardId);
    } else if (e.key === 'e' || e.key === 'E') {
      e.preventDefault();
      window.axisMusic.startEditCard(ui.currentCardId);
    } else if (e.key === 's' || e.key === 'S') {
      window.axisMusic.suspendCard(ui.currentCardId);
    } else if (ui.revealed && ['1', '2', '3', '4'].includes(e.key)) {
      rateCard(ui.currentCardId, Number(e.key));
    }
  }

  // =====================================================
  // PUBLIC CONTROLLER
  // =====================================================
  window.axisMusic = {
    switchView(view) {
      if (view !== 'lab') {
        audio()?.stopGroove();
        audio()?.stopAllNotes();
      }
      ui.view = view;
      localStorage.setItem(VIEW_KEY, view);
      renderMusicView();
    },
    setEditing(flag) {
      ui.isEditing = !!flag;
    },
    setTimbre(t) {
      audio()?.setTimbre(t);
      renderMusicView();
    },
    setCategory(catId) {
      ui.data.settings.focusCategory = catId;
      ui.revealed = false;
      ui.showHint = false;
      ui.editingCardId = null;
      scheduleServerSave();
      renderMusicView();
    },
    setDailyLimit(val) {
      ui.data.settings.dailyNewLimit = Math.max(1, Math.min(40, Number(val) || 8));
      scheduleServerSave();
      renderMusicView();
    },
    addMoreNew(count) {
      ui.data.settings.dailyNewLimit = Math.min(40, (ui.data.settings.dailyNewLimit || 8) + count);
      scheduleServerSave();
      renderMusicView();
    },
    flipCard() {
      ui.revealed = true;
      renderMusicView();
    },
    revealHint() {
      ui.showHint = true;
      renderMusicView();
    },
    rate(cardId, rating) {
      rateCard(cardId, rating);
    },
    playCardAudio(cardId) {
      const card = getAllCards().find((c) => c.id === cardId);
      if (card && card.audio) audio()?.playSpec(card.audio);
    },
    startEditCard(cardId) {
      ui.editingCardId = cardId;
      renderMusicView();
    },
    cancelEditCard() {
      ui.editingCardId = null;
      ui.isEditing = false;
      renderMusicView();
    },
    saveCardEdit(ev, cardId) {
      ev.preventDefault();
      const q = document.getElementById('axis-music-edit-q')?.value?.trim() || '';
      const a = document.getElementById('axis-music-edit-a')?.value?.trim() || '';
      const hint = document.getElementById('axis-music-edit-h')?.value?.trim() || '';
      if (!q || !a) return;
      ui.data.edits[cardId] = { q, a, hint };
      ui.editingCardId = null;
      ui.isEditing = false;
      scheduleServerSave();
      renderMusicView();
    },
    suspendCard(cardId) {
      if (!ui.data.suspended.includes(cardId)) ui.data.suspended.push(cardId);
      ui.revealed = false;
      ui.showHint = false;
      scheduleServerSave();
      renderMusicView();
    },
    toggleAddCard() {
      ui.addingCard = !ui.addingCard;
      ui.isEditing = false;
      renderMusicView();
    },
    createCustomCard(ev) {
      ev.preventDefault();
      const category = document.getElementById('axis-music-new-cat')?.value || 'grammar';
      const q = document.getElementById('axis-music-new-q')?.value?.trim() || '';
      const a = document.getElementById('axis-music-new-a')?.value?.trim() || '';
      const hint = document.getElementById('axis-music-new-h')?.value?.trim() || '';
      if (!q || !a) return;
      ui.data.customCards.unshift({
        id: `custom_${Date.now()}`,
        category,
        q,
        a,
        hint
      });
      ui.addingCard = false;
      ui.isEditing = false;
      scheduleServerSave();
      renderMusicView();
    },
    updateTodayLesson(val) {
      const log = getTodayLog();
      log.lesson = String(val || '');
      scheduleServerSave();
    },

    // Parallel Ear Dojo actions
    setEarMode(mode) {
      ui.earMode = mode;
      ui.previewSelectId = '';
      ui.earPlayedOnce = false;
      startNewEarQuestion(false);
      renderMusicView();
    },
    setDojoSubMode(subMode) {
      ui.dojoSubMode = subMode === 'test' ? 'test' : 'learn';
      if (ui.dojoSubMode === 'test') {
        ui.earPlayedOnce = true;
        startNewEarQuestion(true);
      }
      renderMusicView();
    },
    stepDojo(delta) {
      const steps = getDojoSteps(ui.earMode);
      if (!steps.length) return;
      const active = getActiveStep(ui.earMode);
      const idx = active ? steps.findIndex((s) => s.id === active.id) : 0;
      const nextIdx = Math.max(0, Math.min(steps.length - 1, idx + delta));
      ui.activeStepByMode[ui.earMode] = steps[nextIdx].id;
      ui.previewSelectId = '';
      ui.earPlayedOnce = false;
      startNewEarQuestion(false);
      renderMusicView();
    },
    cycleParallelRoot() {
      const cycle = [54, 52, 57, 60, 50, 'random'];
      const curIdx = cycle.indexOf(ui.parallelRoot);
      const next = cycle[(curIdx + 1) % cycle.length];
      ui.parallelRoot = next;
      if (ui.earQuestion && next !== 'random') {
        ui.earQuestion.root = next;
      }
      renderMusicView();
    },
    setDojoStep(stepId) {
      ui.activeStepByMode[ui.earMode] = stepId;
      ui.previewSelectId = '';
      ui.earPlayedOnce = false;
      startNewEarQuestion(false);
      renderMusicView();
    },
    setParallelRoot(val) {
      ui.parallelRoot = val === 'random' ? 'random' : (Number(val) || 54);
      if (ui.earQuestion && ui.parallelRoot !== 'random') {
        ui.earQuestion.root = ui.parallelRoot;
      }
      renderMusicView();
    },
    setPreviewSelect(val) {
      ui.previewSelectId = String(val || '');
    },
    previewEarItem(itemId) {
      const item = getDojoBank(ui.earMode).find((x) => x.id === itemId);
      if (!item) return;
      playItemInMode(ui.earMode, item, resolvePreviewRoot(), ui.degreeMinor);
    },
    replayEarItem(itemId) {
      const item = getDojoBank(ui.earMode).find((x) => x.id === itemId);
      if (!item || !ui.earQuestion) return;
      playItemInMode(ui.earMode, item, ui.earQuestion.root, ui.earQuestion.isMinor);
    },
    playStepDiff() {
      const step = getActiveStep(ui.earMode);
      if (!step || !step.diff) return;
      audio()?.playParallelDifference(resolvePreviewRoot(), step.diff.semiA, step.diff.semiB);
    },
    toggleDegreeKey() {
      ui.degreeMinor = !ui.degreeMinor;
      ui.earPlayedOnce = true;
      startNewEarQuestion(true);
      renderMusicView();
    },
    playEar() {
      ui.earPlayedOnce = true;
      playCurrentEarQuestion();
      renderMusicView();
    },
    playEarCompare() {
      playEarCompareBaseline();
    },
    nextEar() {
      ui.earPlayedOnce = true;
      startNewEarQuestion(true);
      renderMusicView();
    },
    answerEar(choiceId) {
      answerEarQuestion(choiceId);
    },

    // Groove Lab actions
    setGrooveQuiz(flag) {
      audio()?.stopGroove();
      ui.grooveQuizMode = !!flag;
      ui.grooveQuizFeedback = null;
      if (ui.grooveQuizMode) {
        const grooves = window.AXIS_MUSIC_DATA?.GROOVES || [];
        ui.grooveQuizTarget = grooves[Math.floor(Math.random() * grooves.length)] || null;
      }
      renderMusicView();
    },
    playBlindGroove() {
      const eng = audio();
      if (!eng) return;
      if (eng.groovePlaying) {
        eng.stopGroove();
        renderMusicView();
        return;
      }
      const grooves = window.AXIS_MUSIC_DATA?.GROOVES || [];
      if (!ui.grooveQuizTarget) {
        ui.grooveQuizTarget = grooves[Math.floor(Math.random() * grooves.length)];
      }
      if (!ui.grooveQuizTarget) return;
      eng.grooveBpm = ui.grooveQuizTarget.bpm;
      eng.grooveSwing = ui.grooveQuizTarget.swing;
      eng.startGroove(ui.grooveQuizTarget);
      renderMusicView();
    },
    nextBlindGroove() {
      audio()?.stopGroove();
      const grooves = window.AXIS_MUSIC_DATA?.GROOVES || [];
      const prevId = ui.grooveQuizTarget?.id;
      const pool = grooves.filter((g) => g.id !== prevId);
      ui.grooveQuizTarget = (pool.length ? pool : grooves)[Math.floor(Math.random() * (pool.length || grooves.length))];
      ui.grooveQuizFeedback = null;
      this.playBlindGroove();
    },
    answerBlindGroove(choiceId) {
      if (!ui.grooveQuizTarget) return;
      const isRight = choiceId === ui.grooveQuizTarget.id;
      const log = getTodayLog();
      log.earDrills = (log.earDrills || 0) + 1;
      if (isRight) log.earCorrect = (log.earCorrect || 0) + 1;
      ui.grooveQuizFeedback = { isRight, chosen: choiceId, target: ui.grooveQuizTarget };
      scheduleServerSave();
      renderMusicView();
    },
    selectGroove(id) {
      const eng = audio();
      const grooves = window.AXIS_MUSIC_DATA?.GROOVES || [];
      const g = grooves.find((x) => x.id === id) || grooves[0];
      if (!g || !eng) return;
      eng.grooveId = g.id;
      eng.grooveBpm = g.bpm;
      eng.grooveSwing = g.swing;
      if (eng.groovePlaying) eng.startGroove(g, highlightGrooveStep);
      renderMusicView();
    },
    toggleGroove() {
      const eng = audio();
      const grooves = window.AXIS_MUSIC_DATA?.GROOVES || [];
      const g = grooves.find((x) => x.id === eng.grooveId) || grooves[0];
      if (!eng) return;
      if (eng.groovePlaying) eng.stopGroove();
      else eng.startGroove(g, highlightGrooveStep);
      renderMusicView();
    },
    setGrooveBpm(val) {
      const eng = audio();
      if (eng) eng.grooveBpm = Number(val) || 120;
      renderMusicView();
    },
    setGrooveSwing(val) {
      const eng = audio();
      if (eng) eng.grooveSwing = (Number(val) || 0) / 100;
      renderMusicView();
    },
    tapTempo() {
      const now = Date.now();
      if (ui.taps.length && now - ui.taps[ui.taps.length - 1] > 2200) ui.taps = [];
      ui.taps.push(now);
      if (ui.taps.length > 8) ui.taps.shift();
      if (ui.taps.length >= 2) {
        let sum = 0;
        for (let i = 1; i < ui.taps.length; i++) sum += ui.taps[i] - ui.taps[i - 1];
        ui.tappedBpm = Math.round(60000 / (sum / (ui.taps.length - 1)));
      }
      renderMusicView();
    },
    playPocketNote(midi) {
      audio()?.playNote(midi, 0, 1.05, 0.82);
    },

    // Listening Log actions
    addListeningEntry(ev) {
      ev.preventDefault();
      const track = document.getElementById('axis-listen-track')?.value?.trim() || '';
      const artist = document.getElementById('axis-listen-artist')?.value?.trim() || '';
      const bpm = document.getElementById('axis-listen-bpm')?.value?.trim() || '';
      const keyGuess = document.getElementById('axis-listen-key')?.value?.trim() || '';
      const genre = document.getElementById('axis-listen-genre')?.value?.trim() || '';
      const notes = document.getElementById('axis-listen-notes')?.value?.trim() || '';
      if (!track) return;
      ui.data.listeningLog.unshift({
        id: `listen_${Date.now()}`,
        track,
        artist,
        bpm,
        keyGuess,
        genre,
        notes,
        createdAt: new Date().toISOString()
      });
      const log = getTodayLog();
      log.listeningCount = (log.listeningCount || 0) + 1;
      ui.isEditing = false;
      scheduleServerSave();
      renderMusicView();
    },
    deleteListeningEntry(id) {
      ui.data.listeningLog = (ui.data.listeningLog || []).filter((x) => x.id !== id);
      scheduleServerSave();
      renderMusicView();
    },

    // Palette & Plan actions
    playPaletteScale(id) {
      const p = (window.AXIS_MUSIC_DATA?.PALETTES || []).find((x) => x.id === id);
      if (p) audio()?.playScale(p.rootMidi, p.scaleSemis);
    },
    playPaletteVamp(id) {
      const p = (window.AXIS_MUSIC_DATA?.PALETTES || []).find((x) => x.id === id);
      if (p) audio()?.playProgression([...p.vampChords, p.vampChords[0]], 1.02);
    },
    updatePaletteNote(id, val) {
      if (!ui.data.thawra) ui.data.thawra = { paletteNotes: {}, projectNotes: {} };
      if (!ui.data.thawra.paletteNotes) ui.data.thawra.paletteNotes = {};
      ui.data.thawra.paletteNotes[id] = String(val || '');
      scheduleServerSave();
    },
    updateProjectNotes(val) {
      if (!ui.data.thawra) ui.data.thawra = { paletteNotes: {}, projectNotes: {} };
      if (!ui.data.thawra.projectNotes) ui.data.thawra.projectNotes = {};
      ui.data.thawra.projectNotes.thawra = String(val || '');
      scheduleServerSave();
    },
    stopAudio() {
      audio()?.stopGroove();
      audio()?.stopAllNotes();
    }
  };

  function highlightGrooveStep(step) {
    document.querySelectorAll('.axis-groove-step').forEach((el) => {
      el.classList.toggle('is-now', Number(el.dataset.step) === step);
    });
  }

  window.applyMusicServerData = applyMusicServerData;
  window.renderMusicView = renderMusicView;
  window.initMusic = function initMusic() {
    document.removeEventListener('keydown', handleKeydown);
    document.addEventListener('keydown', handleKeydown);
    const eng = audio();
    if (eng) {
      eng.onStatusChange = () => updateAudioStatusLabel();
      // Quietly preload Grand Piano + Bass so first click is crisp real audio
      eng.preloadInstrument('piano');
      eng.preloadBass();
    }
    renderMusicView();
  };
})();
