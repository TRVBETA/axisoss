/* ------------------------------------------
   AXIS OS // music.js
   Built-in Spaced Repetition (Anki-style SRS),
   Web Audio Synth & Ear Trainer, Rhythm/Groove Lab,
   Active Listening Log, and Sound Palettes.
   Cross-device synced via /api/coredata (music-save + sync-delta)
   with instant localStorage fallback.
   ------------------------------------------ */

(function () {
  'use strict';

  const STORAGE_KEY = 'axis_music_study_v1';
  const LEGACY_THAWRA_KEY = 'axis_thawra_plan_state';
  const VIEW_KEY = 'axis_music_view_v2';
  const DAY_MS = 86400000;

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
  // WEB AUDIO ENGINE (Works offline & on cheap speakers)
  // =====================================================
  const audioEngine = {
    ctx: null,
    grooveTimer: null,
    groovePlaying: false,
    grooveStep: 0,
    grooveId: 'trap_halftime',
    grooveBpm: 140,
    grooveSwing: 0,

    ensure() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        this.ctx = new AC();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    },

    midiToFreq(midi) {
      return 440 * Math.pow(2, (midi - 69) / 12);
    },

    playNote(midi, startOffset = 0, duration = 0.55, gainPeak = 0.22) {
      const ctx = this.ensure();
      if (!ctx) return;
      const now = ctx.currentTime + startOffset;

      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      // Warm electric-piano-like tone (clear even on phone speakers)
      osc1.type = 'triangle';
      osc2.type = 'sine';
      const freq = this.midiToFreq(midi);
      osc1.frequency.setValueAtTime(freq, now);
      osc2.frequency.setValueAtTime(freq * 2, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2200, now);
      filter.frequency.exponentialRampToValueAtTime(700, now + duration);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.22, now);

      osc1.connect(filter);
      osc2.connect(g2);
      g2.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + duration + 0.03);
      osc2.stop(now + duration + 0.03);
    },

    playChord(notes, startOffset = 0, duration = 0.95) {
      const peak = Math.min(0.18, 0.42 / Math.max(1, notes.length));
      notes.forEach((m, idx) => {
        this.playNote(m, startOffset + idx * 0.025, duration, peak);
      });
    },

    playScale(root, semis) {
      semis.forEach((s, idx) => {
        this.playNote(root + s, idx * 0.24, 0.36, 0.2);
      });
    },

    playInterval(root, semis) {
      this.playNote(root, 0, 0.42, 0.22);
      this.playNote(root + semis, 0.44, 0.48, 0.22);
      // Then harmonic together
      this.playNote(root, 1.02, 0.72, 0.16);
      this.playNote(root + semis, 1.02, 0.72, 0.16);
    },

    playProgression(chords) {
      chords.forEach((ch, idx) => {
        this.playChord(ch, idx * 0.85, 0.82);
      });
    },

    playSpec(spec) {
      if (!spec) return;
      if (spec.type === 'interval') this.playInterval(spec.root, spec.semis);
      else if (spec.type === 'chord') this.playChord(spec.notes, 0, 1.05);
      else if (spec.type === 'scale') this.playScale(spec.root, spec.semis);
      else if (spec.type === 'progression') this.playProgression(spec.chords);
    },

    // Drum synth hits for Groove Lab
    playKick(time) {
      const ctx = this.ensure();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, time);
      osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);
      gain.gain.setValueAtTime(0.45, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(time);
      osc.stop(time + 0.2);
    },

    playSnare(time) {
      const ctx = this.ensure();
      if (!ctx) return;
      // Short filtered noise burst + body tone
      const bufferSize = Math.floor(ctx.sampleRate * 0.12);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(1100, time);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.24, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.12);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(time);

      const body = ctx.createOscillator();
      const bGain = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(185, time);
      body.frequency.exponentialRampToValueAtTime(110, time + 0.06);
      bGain.gain.setValueAtTime(0.18, time);
      bGain.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
      body.connect(bGain);
      bGain.connect(ctx.destination);
      body.start(time);
      body.stop(time + 0.09);
    },

    playHat(time) {
      const ctx = this.ensure();
      if (!ctx) return;
      const bufferSize = Math.floor(ctx.sampleRate * 0.04);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(6500, time);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.11, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.038);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(time);
    },

    stopGroove() {
      if (this.grooveTimer) {
        clearTimeout(this.grooveTimer);
        this.grooveTimer = null;
      }
      this.groovePlaying = false;
      this.grooveStep = 0;
    },

    startGroove(grooveObj) {
      this.stopGroove();
      const ctx = this.ensure();
      if (!ctx || !grooveObj) return;
      this.groovePlaying = true;
      this.grooveStep = 0;

      const tick = () => {
        if (!this.groovePlaying) return;
        const step = this.grooveStep;
        const now = ctx.currentTime + 0.02;
        if (grooveObj.kick[step]) this.playKick(now);
        if (grooveObj.snare[step]) this.playSnare(now);
        if (grooveObj.hat[step]) this.playHat(now);

        // Highlight active step cell without full rerender
        document.querySelectorAll('.axis-groove-step').forEach((el) => {
          el.classList.toggle('is-now', Number(el.dataset.step) === step);
        });

        const base16thMs = (60000 / this.grooveBpm) / 4;
        const isOdd = step % 2 === 1;
        const swingOffset = base16thMs * this.grooveSwing;
        const delayMs = isOdd ? Math.max(40, base16thMs - swingOffset) : base16thMs + swingOffset;

        this.grooveStep = (step + 1) % 16;
        this.grooveTimer = setTimeout(tick, delayMs);
      };
      tick();
    }
  };

  // =====================================================
  // MODULE STATE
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

    // Ear trainer state
    earMode: 'intervals', // intervals | chords | modes
    earQuestion: null,
    earFeedback: null,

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

  // =====================================================
  // DECK + SRS ENGINE (SM-2 with Anki learning steps)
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
      if (active) {
        streak++;
      } else if (i === 0) {
        // Today not done yet doesn't kill yesterday's streak
        continue;
      } else {
        break;
      }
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

    // Order: ready learning → due reviews → today's new cards → waiting learning cards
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
      // Again: requeue in 10 minutes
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
  // EAR TRAINER ENGINE
  // =====================================================
  const EAR_BANKS = {
    intervals: [
      { id: 'm2', label: 'Minor 2nd (b2)', semis: 1 },
      { id: 'M2', label: 'Major 2nd (2)', semis: 2 },
      { id: 'm3', label: 'Minor 3rd (b3)', semis: 3 },
      { id: 'M3', label: 'Major 3rd (3)', semis: 4 },
      { id: 'P4', label: 'Perfect 4th (4)', semis: 5 },
      { id: 'TT', label: 'Tritone (#4/b5)', semis: 6 },
      { id: 'P5', label: 'Perfect 5th (5)', semis: 7 },
      { id: 'm6', label: 'Minor 6th (b6)', semis: 8 },
      { id: 'M6', label: 'Major 6th (6)', semis: 9 },
      { id: 'm7', label: 'Minor 7th (b7)', semis: 10 },
      { id: 'M7', label: 'Major 7th (7)', semis: 11 }
    ],
    chords: [
      { id: 'maj', label: 'Major Triad', semis: [0, 4, 7] },
      { id: 'min', label: 'Minor Triad', semis: [0, 3, 7] },
      { id: 'dim', label: 'Diminished', semis: [0, 3, 6] },
      { id: 'maj7', label: 'Major 7th', semis: [0, 4, 7, 11] },
      { id: 'min7', label: 'Minor 7th', semis: [0, 3, 7, 10] },
      { id: 'dom7', label: 'Dominant 7th', semis: [0, 4, 7, 10] }
    ],
    modes: [
      { id: 'ionian', label: 'Ionian (Major)', semis: [0, 2, 4, 5, 7, 9, 11, 12], compare: 'major' },
      { id: 'dorian', label: 'Dorian (nat 6)', semis: [0, 2, 3, 5, 7, 9, 10, 12], compare: 'minor' },
      { id: 'phrygian', label: 'Phrygian (b2)', semis: [0, 1, 3, 5, 7, 8, 10, 12], compare: 'minor' },
      { id: 'lydian', label: 'Lydian (#4)', semis: [0, 2, 4, 6, 7, 9, 11, 12], compare: 'major' },
      { id: 'mixolydian', label: 'Mixolydian (b7)', semis: [0, 2, 4, 5, 7, 9, 10, 12], compare: 'major' },
      { id: 'aeolian', label: 'Aeolian (Nat Minor)', semis: [0, 2, 3, 5, 7, 8, 10, 12], compare: 'minor' }
    ]
  };

  function startNewEarQuestion(autoPlay = true) {
    const bank = EAR_BANKS[ui.earMode] || EAR_BANKS.intervals;
    const item = bank[Math.floor(Math.random() * bank.length)];
    const root = 52 + Math.floor(Math.random() * 12); // E3 to D#4
    ui.earQuestion = { mode: ui.earMode, item, root };
    ui.earFeedback = null;
    if (autoPlay) playCurrentEarQuestion();
  }

  function playCurrentEarQuestion() {
    if (!ui.earQuestion) startNewEarQuestion(false);
    const { mode, item, root } = ui.earQuestion;
    if (mode === 'intervals') audioEngine.playInterval(root, item.semis);
    else if (mode === 'chords') audioEngine.playChord(item.semis.map((s) => root + s), 0, 1.0);
    else if (mode === 'modes') audioEngine.playScale(root, item.semis);
  }

  function playEarCompareBaseline() {
    if (!ui.earQuestion || ui.earQuestion.mode !== 'modes') return;
    const { item, root } = ui.earQuestion;
    const baseSemis = item.compare === 'major'
      ? [0, 2, 4, 5, 7, 9, 11, 12]
      : [0, 2, 3, 5, 7, 8, 10, 12];
    audioEngine.playScale(root, baseSemis);
  }

  function answerEarQuestion(choiceId) {
    if (!ui.earQuestion) return;
    const isRight = choiceId === ui.earQuestion.item.id;
    const log = getTodayLog();
    log.earDrills = (log.earDrills || 0) + 1;
    if (isRight) log.earCorrect = (log.earCorrect || 0) + 1;
    ui.earFeedback = {
      isRight,
      chosen: choiceId,
      answerLabel: ui.earQuestion.item.label
    };
    scheduleServerSave();
    renderMusicView();
  }

  // =====================================================
  // RENDERING
  // =====================================================
  function renderHeader() {
    const tabs = [
      { id: 'study', label: 'STUDY' },
      { id: 'lab', label: 'EAR & RHYTHM' },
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
          <div class="row" style="gap: 10px; align-items: center;">
            <button type="button" class="tactical-btn tactical-btn-primary" onclick="window.axisMusic.playCardAudio('${card.id}')">▶ PLAY SOUND (A)</button>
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
          <button type="button" class="tactical-btn tactical-btn-primary" onclick="window.axisMusic.switchView('lab')">GO TO EAR & RHYTHM LAB →</button>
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
    if (!ui.earQuestion || ui.earQuestion.mode !== ui.earMode) {
      startNewEarQuestion(false);
    }
    const bank = EAR_BANKS[ui.earMode] || EAR_BANKS.intervals;
    const todayLog = getTodayLog();
    const acc = todayLog.earDrills ? Math.round((todayLog.earCorrect / todayLog.earDrills) * 100) : 0;

    const grooves = window.AXIS_MUSIC_DATA?.GROOVES || [];
    const activeGroove = grooves.find((g) => g.id === audioEngine.grooveId) || grooves[0];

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

    return `
      <section class="grid grid-cols-1 md-grid-cols-2" style="gap: 20px; align-items: start;">
        <div class="cockpit-card stack stack-md">
          <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 8px;">
            <span class="font-mono text-base font-semibold text-accent">EAR TRAINER</span>
            <span class="font-mono text-sm text-muted">TODAY: ${todayLog.earCorrect || 0}/${todayLog.earDrills || 0} (${acc}%)</span>
          </div>

          <div class="row flex-wrap" style="gap: 6px;">
            ${['intervals', 'chords', 'modes'].map((m) => `
              <button type="button" class="tactical-btn axis-music-pill ${ui.earMode === m ? 'active' : ''}" onclick="window.axisMusic.setEarMode('${m}')">${m.toUpperCase()}</button>
            `).join('')}
          </div>

          <div class="row flex-wrap" style="gap: 8px;">
            <button type="button" class="tactical-btn tactical-btn-primary" onclick="window.axisMusic.playEar()">▶ PLAY SOUND</button>
            ${ui.earMode === 'modes' ? `<button type="button" class="tactical-btn" onclick="window.axisMusic.playEarCompare()">COMPARE BASELINE</button>` : ''}
            <button type="button" class="tactical-btn" onclick="window.axisMusic.nextEar()">NEXT →</button>
          </div>

          ${ui.earFeedback ? `
            <div class="axis-music-feedback ${ui.earFeedback.isRight ? 'is-ok' : 'is-bad'}">
              ${ui.earFeedback.isRight ? 'LOCKED IN — ' : 'MISSED — '}<strong>${escapeHtml(ui.earFeedback.answerLabel)}</strong>
            </div>
          ` : ''}

          <div class="axis-ear-grid">
            ${bank.map((opt) => {
              let cls = '';
              if (ui.earFeedback) {
                if (opt.id === ui.earQuestion.item.id) cls = 'is-correct';
                else if (opt.id === ui.earFeedback.chosen && !ui.earFeedback.isRight) cls = 'is-wrong';
              }
              return `<button type="button" class="tactical-btn axis-ear-opt ${cls}" onclick="window.axisMusic.answerEar('${opt.id}')">${escapeHtml(opt.label)}</button>`;
            }).join('')}
          </div>
        </div>

        <div class="cockpit-card stack stack-md">
          <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 8px;">
            <span class="font-mono text-base font-semibold text-cyan">RHYTHM & GROOVE LAB</span>
            <button type="button" class="tactical-btn ${audioEngine.groovePlaying ? 'active' : 'tactical-btn-primary'}" onclick="window.axisMusic.toggleGroove()">
              ${audioEngine.groovePlaying ? '■ STOP' : '▶ PLAY GROOVE'}
            </button>
          </div>

          <select class="tactical-select w-full" onchange="window.axisMusic.selectGroove(this.value)">
            ${grooves.map((g) => `<option value="${g.id}" ${g.id === activeGroove.id ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
          </select>

          <div class="text-sm text-muted" style="line-height: 1.55;">
            <strong style="color: var(--text-main);">${escapeHtml(activeGroove.tag)}</strong><br/>
            ${escapeHtml(activeGroove.explain)}
          </div>

          <div class="row flex-wrap" style="gap: 14px; align-items: center;">
            <label class="font-mono text-sm text-muted" style="flex:1; min-width:120px;">
              BPM: <strong style="color:var(--text-main);">${audioEngine.grooveBpm}</strong>
              <input type="range" min="65" max="175" value="${audioEngine.grooveBpm}" style="width:100%;" oninput="window.axisMusic.setGrooveBpm(this.value)">
            </label>
            <label class="font-mono text-sm text-muted" style="flex:1; min-width:120px;">
              SWING: <strong style="color:var(--text-main);">${Math.round(50 + audioEngine.grooveSwing * 50)}%</strong>
              <input type="range" min="0" max="32" value="${Math.round(audioEngine.grooveSwing * 100)}" style="width:100%;" oninput="window.axisMusic.setGrooveSwing(this.value)">
            </label>
          </div>

          <div class="axis-groove-grid">
            ${['HAT', 'SNR', 'KCK'].map((label, rIdx) => {
              const arr = rIdx === 0 ? activeGroove.hat : rIdx === 1 ? activeGroove.snare : activeGroove.kick;
              return `
                <div class="axis-groove-row">
                  <span class="axis-groove-lbl">${label}</span>
                  ${arr.map((on, sIdx) => `<span class="axis-groove-step ${on ? 'is-on' : ''} ${sIdx % 4 === 0 ? 'is-beat' : ''}" data-step="${sIdx}"></span>`).join('')}
                </div>
              `;
            }).join('')}
          </div>

          <div class="divider"></div>

          <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 10px;">
            <div>
              <div class="font-mono text-sm font-semibold">TAP TEMPO (FOR ANY SONG)</div>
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
          <div class="text-sm text-muted">Turn passive listening into ear training. 3 minutes per song: tap BPM, hum the root, name the groove, write ONE thing that makes it hit.</div>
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
          <span class="font-mono text-base font-semibold text-cyan">SOUND PALETTES (CLICK TO HEAR SCALE OR VAMP)</span>
          <span class="font-mono text-sm text-muted">SYNCED ACROSS DEVICES</span>
        </div>
        <div class="grid grid-cols-1 md-grid-cols-3" style="gap: 16px;">
          ${palettes.map((p) => `
            <div class="cockpit-card-flat stack stack-sm" style="padding: 16px;">
              <div class="row" style="justify-content: space-between; align-items: center;">
                <div class="font-mono font-semibold">${escapeHtml(p.name)}</div>
                <span class="badge badge-accent">${escapeHtml(p.keyLabel)}</span>
              </div>
              <div class="text-sm text-muted">${escapeHtml(p.bpm)} • ${escapeHtml(p.ref)}</div>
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
            <div><strong>2. Ear & Rhythm Lab (5 min):</strong> 10 ear reps (intervals → chords → modes) + feel one groove pocket.</div>
            <div><strong>3. Track Deconstruction (3 min):</strong> Break down 1 song/day in Listen Log (BPM, home note, groove, why it hits).</div>
            <div class="text-muted">When your new headphones land, you won’t be guessing in FL anymore — you’ll already hear the mode, intervals, and pocket before opening the piano roll.</div>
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
  // KEYBOARD SHORTCUTS (Desktop study speed)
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
      if (view !== 'lab') audioEngine.stopGroove();
      ui.view = view;
      localStorage.setItem(VIEW_KEY, view);
      renderMusicView();
    },
    setEditing(flag) {
      ui.isEditing = !!flag;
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
      if (card && card.audio) audioEngine.playSpec(card.audio);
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

    // Ear trainer actions
    setEarMode(mode) {
      ui.earMode = mode;
      startNewEarQuestion(true);
      renderMusicView();
    },
    playEar() {
      playCurrentEarQuestion();
    },
    playEarCompare() {
      playEarCompareBaseline();
    },
    nextEar() {
      startNewEarQuestion(true);
      renderMusicView();
    },
    answerEar(choiceId) {
      answerEarQuestion(choiceId);
    },

    // Groove Lab actions
    selectGroove(id) {
      const grooves = window.AXIS_MUSIC_DATA?.GROOVES || [];
      const g = grooves.find((x) => x.id === id) || grooves[0];
      if (!g) return;
      audioEngine.grooveId = g.id;
      audioEngine.grooveBpm = g.bpm;
      audioEngine.grooveSwing = g.swing;
      if (audioEngine.groovePlaying) audioEngine.startGroove(g);
      renderMusicView();
    },
    toggleGroove() {
      const grooves = window.AXIS_MUSIC_DATA?.GROOVES || [];
      const g = grooves.find((x) => x.id === audioEngine.grooveId) || grooves[0];
      if (audioEngine.groovePlaying) audioEngine.stopGroove();
      else audioEngine.startGroove(g);
      renderMusicView();
    },
    setGrooveBpm(val) {
      audioEngine.grooveBpm = Number(val) || 120;
      renderMusicView();
    },
    setGrooveSwing(val) {
      audioEngine.grooveSwing = (Number(val) || 0) / 100;
      renderMusicView();
    },
    tapTempo() {
      const now = Date.now();
      if (ui.taps.length && now - ui.taps[ui.taps.length - 1] > 2200) {
        ui.taps = [];
      }
      ui.taps.push(now);
      if (ui.taps.length > 8) ui.taps.shift();
      if (ui.taps.length >= 2) {
        let sum = 0;
        for (let i = 1; i < ui.taps.length; i++) sum += ui.taps[i] - ui.taps[i - 1];
        const avgMs = sum / (ui.taps.length - 1);
        ui.tappedBpm = Math.round(60000 / avgMs);
      }
      renderMusicView();
    },
    playPocketNote(midi) {
      audioEngine.playNote(midi, 0, 0.7, 0.24);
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
      if (p) audioEngine.playScale(p.rootMidi, p.scaleSemis);
    },
    playPaletteVamp(id) {
      const p = (window.AXIS_MUSIC_DATA?.PALETTES || []).find((x) => x.id === id);
      if (p) audioEngine.playProgression([...p.vampChords, p.vampChords[0]]);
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
      audioEngine.stopGroove();
    }
  };

  window.applyMusicServerData = applyMusicServerData;
  window.renderMusicView = renderMusicView;
  window.initMusic = function initMusic() {
    document.removeEventListener('keydown', handleKeydown);
    document.addEventListener('keydown', handleKeydown);
    renderMusicView();
  };
})();
