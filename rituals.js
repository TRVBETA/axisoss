/* ------------------------------------------
   AXIS OS // rituals.js
   Native Rituals module:
   1) Daily Body Work (20-min Build & Correct, real coach videos, timer)
   2) Face Ritual (Acretin 0.025% ramp-up cadence & daily check-in)
   Server-backed via /api/daily?ns=rituals + sync-delta, with local fallback.
   ------------------------------------------ */

(function () {
  'use strict';

  const STORAGE_KEY = 'axis_rituals_state_v1';
  const DAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

  window.axisPendingRitualsMutation = false;

  function cairoDayKey(offsetDays = 0) {
    const shifted = new Date(Date.now() - 6 * 60 * 60 * 1000 + offsetDays * 86400000);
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

  function cairoWeekdayIndex() {
    const shifted = new Date(Date.now() - 6 * 60 * 60 * 1000);
    try {
      const wd = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Africa/Cairo',
        weekday: 'short'
      }).format(shifted);
      const map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      return map[wd] ?? shifted.getDay();
    } catch {
      return shifted.getDay();
    }
  }

  function isGymDayToday() {
    const wd = cairoWeekdayIndex();
    return wd === 0 || wd === 1 || wd === 2; // Sun, Mon, Tue
  }

  function escapeRitualHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function defaultState() {
    return {
      dayMode: 'A',
      bodyWorkDays: {},
      face: {
        product: 'Acretin 0.025%',
        startDate: cairoDayKey(0),
        azelaicActive: false,
        days: {}
      },
      updatedAt: null
    };
  }

  function loadLocalState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return defaultState();
      return mergeState(defaultState(), parsed);
    } catch {
      return defaultState();
    }
  }

  function mergeState(base, incoming) {
    const src = incoming && typeof incoming === 'object' ? incoming : {};
    return {
      dayMode: String(src.dayMode || base.dayMode || 'A').toUpperCase() === 'B' ? 'B' : 'A',
      bodyWorkDays: (src.bodyWorkDays && typeof src.bodyWorkDays === 'object') ? { ...src.bodyWorkDays } : { ...base.bodyWorkDays },
      face: {
        product: String(src.face?.product || base.face.product || 'Acretin 0.025%'),
        startDate: /^\d{4}-\d{2}-\d{2}$/.test(String(src.face?.startDate || '')) ? src.face.startDate : base.face.startDate,
        azelaicActive: !!src.face?.azelaicActive,
        days: (src.face?.days && typeof src.face.days === 'object') ? { ...src.face.days } : { ...base.face.days }
      },
      updatedAt: src.updatedAt || base.updatedAt || null
    };
  }

  function persistLocalState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(ritualsState.data));
    } catch {}
  }

  const ritualsState = {
    data: loadLocalState(),
    syncMode: 'local', // 'server' | 'local' | 'migration'
    lastError: '',
    activeBlockIdx: 0,
    activeSubIdx: 0,
    showInlineVideo: false,
    faceGuideOpen: false,
    timerRunning: false,
    timerRem: 180,
    timerInterval: null,
    breathTick: 0,
    audioCtx: null
  };

  function getBodyBlocks() {
    const isDayA = ritualsState.data.dayMode !== 'B';
    const armorBlock = isDayA ? {
      id: 'armor_a',
      num: '04',
      daily: true,
      gymCore: false,
      timeLabel: '3 min',
      seconds: 180,
      prop: 'Floor or 2 Book Stacks',
      title: 'Day A Armor: Floor L-Sit Holds (+ Neck Ladder)',
      corrects: 'Anterior core sag (APT) & shoulder elevation',
      builds: 'Straight-arm scapular depression & deep core compression',
      subMoves: [
        {
          name: 'Floor L-Sit Holds',
          vid: 'cu0fHp8HCDo',
          channel: 'FitnessFAQs',
          videoTitle: 'Best Exercises To Increase L-SIT HOLD',
          focus: 'Elbows locked, push shoulders hard down away from ears; tuck → 1-leg → full.'
        },
        {
          name: '4-Way Neck Ref (WhatsApp)',
          vid: 'KFV01Ieas4g',
          channel: 'LPS Athletic',
          videoTitle: 'How to 4 Way Manual Neck',
          focus: 'Already tracked via your 3×/wk WhatsApp neck ladder — keep teeth apart (soft jaw).'
        }
      ],
      cues: [
        'Floor L-Sit: Hands beside hips on floor or two equal book stacks, elbows LOCKED, push shoulders hard DOWN away from ears.',
        'Progress foot-assisted tuck → full knee tuck → 1-leg → 90° straight-leg L-sit; accumulate 45–60s total.',
        'Neck ladder runs separately 3×/wk on your WhatsApp bot (tempo 2s/1-2s/4-6s, teeth apart).'
      ],
      dosage: '3 min (accumulate 45–60s crisp L-sit holds). Off-gym days priority.',
      guardrail: 'Never let shoulders shrug toward ears or clench teeth while holding compression.'
    } : {
      id: 'armor_b',
      num: '04',
      daily: true,
      gymCore: false,
      timeLabel: '5 min',
      seconds: 300,
      prop: 'Bath Towel + Heavy Backpack',
      title: 'Day B Armor: Towel Max Isos + Suitcase March',
      corrects: 'Lateral pelvic shift & asymmetric right-hip loading',
      builds: 'Max neural tendon strength, traps, grip & anti-tilt obliques',
      subMoves: [
        {
          name: 'Towel Max Isometrics',
          vid: 'TEH7zoPIJRA',
          channel: 'Mike Dewar | J2FIT',
          videoTitle: 'Isometric Towel Deadlift - NO WEIGHTS NEEDED',
          focus: 'Stand on folded towel, feet straight ahead, ramp smoothly to 6s max pull.'
        },
        {
          name: 'Backpack Suitcase March',
          vid: 'FWLIxyvYgTM',
          channel: 'Mission MVMT',
          videoTitle: 'Suitcase Marching',
          focus: 'Heavy book backpack in ONE hand; march slowly in place with zero torso lean.'
        }
      ],
      cues: [
        'Towel Iso (2.5m): Stand on folded bath towel, FEET STRAIGHT AHEAD & ribs tucked. Ramp to 100% pull × 6s × 3 sets.',
        'Suitcase March (2.5m): Heavy backpack (10–18 kg books) in ONE hand. Stand tall (zero leaning!) and march slowly 45s/hand × 2.',
        'Watch that right foot—land straight ahead without spinning outward.'
      ],
      dosage: '5 min total (3 × 6s max pulls + 2 × 45s/hand march). Off-gym days priority.',
      guardrail: 'Do not hyper-arch lower back into APT on max pulls or lean sideways during the march.'
    };

    return [
      {
        id: 'fascia_pogo',
        num: '01',
        daily: true,
        gymCore: true,
        timeLabel: '3 min',
        seconds: 180,
        prop: 'Tennis Ball + Barefoot Floor',
        title: 'Plantar Fascia Roll + Barefoot Pogo Hops',
        corrects: 'Stiff plantar/posterior fascia & clunky out-toed running',
        builds: 'Achilles elastic spring, calf durability & light footwork',
        subMoves: [
          {
            name: 'Barefoot Pogo Hops',
            vid: '7SIfCcfP4g0',
            channel: 'The Irish Physio TV',
            videoTitle: 'Pogo hops | plyometric exercise for runners',
            focus: 'Straight parallel feet, soft knees, silent bouncy hops off balls of feet.'
          },
          {
            name: 'Plantar Ball Roll',
            vid: 'P3oBz2S511Y',
            channel: 'Elite Performance Institute',
            videoTitle: 'Ball Rolling For Plantar Fasciitis',
            focus: 'Slow 30s/foot shear heel-to-toe while exhaling on tight spots.'
          }
        ],
        cues: [
          'Roll (1 min): Barefoot over a tennis ball or frozen bottle (30s/foot) from heel to toes while exhaling.',
          'Pogos (2 min): Align BOTH feet straight ahead. Micro-bend knees, bounce quietly 3–5 cm off balls of feet.',
          '2 × 45s silent pogos + crisp boxer skips.'
        ],
        dosage: '3 min daily (1 min roll + 2 min barefoot pogos).',
        guardrail: 'Stay quiet and light—never stomp flat-footed or let the right toe spin outward.'
      },
      {
        id: 'hip_atg',
        num: '02',
        daily: true,
        gymCore: true,
        timeLabel: '4 min',
        seconds: 240,
        prop: 'Floor + Book (Optional Backpack)',
        title: '90/90 Right-Hip IR + Pelvic-Tucked ATG Split Squat',
        corrects: 'Stuck right-hip external rotation (duck foot) & tight APT hip flexors',
        builds: 'Single-leg quad/glute power, bulletproof knees & hip symmetry',
        subMoves: [
          {
            name: '90/90 Right-Hip IR',
            vid: 'QACgiz_vMyM',
            channel: 'B4 Fitness',
            videoTitle: 'How to Execute the 90/90 for Hip Internal Rotation',
            focus: 'Keep back knee down and lift back heel — extra reps on RIGHT hip.',
            bonusVid: '31FPKiJVO7k',
            bonusLabel: 'Conor Harris Deep Dive ↗'
          },
          {
            name: 'ATG Split Squat',
            vid: '9I06taRrGyI',
            channel: 'Ruben Parada',
            videoTitle: 'Knees Over Toes Split Squat Tutorial',
            focus: 'Front foot straight ahead, slight tailbone tuck, hamstring covers calf.'
          }
        ],
        cues: [
          '90/90 Hip IR (2m): Seated 90/90 on floor. Press back knee down & lift back heel (6 Left, 10 RIGHT!) + 8 windshield wipers.',
          'ATG Split Squat (2m): Front foot straight ahead. Gently tuck tailbone (squeeze back glute) BEFORE driving front knee past toes.',
          'Skip weighted split squats on Monday (Leg Day); wear a book backpack on off-gym days.'
        ],
        dosage: '4 min daily (2 min 90/90 IR + 2 × 8 slow ATG split squats/leg).',
        guardrail: 'Never force through front-hip pinching (lean torso away slightly) and don’t arch low back.'
      },
      {
        id: 'serratus_push',
        num: '03',
        daily: true,
        gymCore: true,
        timeLabel: '4 min',
        seconds: 240,
        prop: 'Wall + Floor',
        title: 'Serratus Wall Slides → Pseudo-Planche Push-Up Plus',
        corrects: 'Medial scapular winging, unstable scapula & APT core sag',
        builds: 'Dense chest, front delts, straight-arm shoulder armor & hollow core',
        subMoves: [
          {
            name: 'Serratus Wall Slides',
            vid: 'rel5a-IqhhE',
            channel: 'Squat University',
            videoTitle: 'Fix Scapular Winging FAST (3 Simple Steps!)',
            focus: 'Forearms pressed into wall, ribs locked down, slide up without shrugging traps.'
          },
          {
            name: 'Pseudo-Planche Push-Up',
            vid: 'TZ63httkob4',
            channel: 'FitnessFAQs',
            videoTitle: 'How To Planche Push-Up (BEST PROGRESSIONS)',
            focus: 'Hollow body, lean shoulders past hands, 1s serratus protraction push at top.'
          }
        ],
        cues: [
          'Wall Slides (1.5m): Forearms on wall, RIBS TUCKED DOWN. Press into wall to wrap shoulder blades forward × 10 slow reps.',
          'Pseudo-Planche Push-Up Plus (2.5m, Off-Gym Days): Fingers out 45°, hollow body, lean shoulders past wrists, push floor away 1s at top.',
          'On Sun/Mon/Tue (Gym Days): do Wall Slides only so you stay fresh for gym presses.'
        ],
        dosage: '1.5 min on Gym Days • 4 min on Off-Gym Days.',
        guardrail: 'Keep ribs locked down—if low back sags or shoulder blades pinch together, reduce forward lean.'
      },
      armorBlock,
      {
        id: 'reset_9090',
        num: '05',
        daily: true,
        gymCore: true,
        timeLabel: '3 min',
        seconds: 180,
        prop: 'Bed Edge or Wall',
        title: '90-90 Heel-Dig APT & Rib-Drop Reset (4-8-2)',
        corrects: 'Anterior Pelvic Tilt, flared ribs, cortisol spike & jaw clenching',
        builds: 'Diaphragm control, CO₂ tolerance & post-gym mental clarity',
        subMoves: [
          {
            name: 'PRI 90/90 Hip Lift',
            vid: '3x2uhhcu-LA',
            channel: 'Neal Hallinan',
            videoTitle: 'Postural Restoration 90/90 With Hip Shift',
            focus: 'Heels dig gently to fire hamstrings, 2cm tailbone scoop, 8s full exhale to drop ribs.'
          },
          {
            name: 'Spiral Open-Book',
            vid: 'peeW19ofFUg',
            channel: 'Elite Performance Institute',
            videoTitle: 'Thoracic Rotation Open Book',
            focus: 'Top knee pinned down; glide thoracic spine open on exhale to unwind spiral fascia & jaw.'
          }
        ],
        cues: [
          'Heels on bed edge/wall (knees & hips 90°). Gently pull heels down to turn hamstrings on & scoop tailbone 2 cm (don’t clench glutes).',
          'Exhale 8s fully until lower ribs drop & side abs engage → pause 2s → soft 4s nasal inhale into upper back.',
          'Lips closed, teeth slightly apart, tongue light on palate.'
        ],
        dosage: '3–4 min daily (8–10 slow 4-8-2 breaths — ideal post-gym or before sleep).',
        guardrail: 'Keep throat, neck, and jaw 100% soft—zero shoulder shrugging on inhale.'
      },
      {
        id: 'shadow_engine',
        num: '06',
        daily: false,
        gymCore: false,
        timeLabel: '11 min (2×/Wk)',
        seconds: 180,
        prop: '2×2m Floor Space',
        title: '2×/Wk Engine: Switch-Stance Shadowboxing',
        corrects: 'Spiral fascial stiffness, one-sided hip twist & running air-hunger',
        builds: 'VO₂ max engine, rapid agility, fighting reflexes & work capacity',
        subMoves: [
          {
            name: 'Shadowboxing 3×3m',
            vid: 'J4j3AOVWuHE',
            channel: 'Tony Jeffries',
            videoTitle: 'Quick Shadow Boxing Tutorial by Olympian',
            focus: 'Light bouncy feet, chin tucked, loose shoulders, switch stances every round.'
          }
        ],
        cues: [
          'Run twice a week on off-gym days (Wed–Sat) — or swap for 15–20m nasal incline walk at gym.',
          'Bounce light on balls of feet, chin tucked, jaw loose; flow jab-cross-hook + head slips + pivots.',
          'Switch stances (orthodox ↔ southpaw) each round for symmetrical hip rotation; strict nasal breathing in 1m rests.'
        ],
        dosage: '2×/week • 3 rounds × 3 min work + 1 min strict nasal rest.',
        guardrail: 'Stay loose—hunched tense shoulders drain stamina fast and tighten neck/jaw.'
      }
    ];
  }

  // ---- Face / Acretin 0.025% ramp-up logic ----
  function computeFaceRampMeta() {
    const face = ritualsState.data.face;
    const today = cairoDayKey(0);
    const startMs = new Date(`${face.startDate || today}T12:00:00+02:00`).getTime();
    const todayMs = new Date(`${today}T12:00:00+02:00`).getTime();
    const daysSince = Number.isFinite(startMs) ? Math.max(0, Math.floor((todayMs - startMs) / 86400000)) : 0;
    const weekNum = Math.floor(daysSince / 7) + 1;

    let phaseLabel = 'WEEK 1–2 // RAMP-IN';
    let targetPerWeek = 2;
    let cadenceText = '2 nights/week with rest nights between';
    if (weekNum >= 5) {
      phaseLabel = 'WEEK 5+ // STEADY';
      targetPerWeek = 7;
      cadenceText = 'Nightly if calm (hold 0.025% for 2–3 mo)';
    } else if (weekNum >= 3) {
      phaseLabel = 'WEEK 3–4 // ALTERNATING';
      targetPerWeek = 3;
      cadenceText = 'Every other night';
    }

    const last7 = [];
    for (let i = -6; i <= 0; i++) {
      const key = cairoDayKey(i);
      const dObj = new Date(`${key}T12:00:00+02:00`);
      const entry = face.days?.[key] || { amSpf: false, pm: '' };
      last7.push({
        key,
        shortDay: DAY_NAMES[dObj.getDay()],
        isToday: i === 0,
        amSpf: !!entry.amSpf,
        pm: entry.pm || ''
      });
    }

    const acretinLast7 = last7.filter(d => d.pm === 'acretin').length;
    const yesterday = last7[last7.length - 2];
    const todayEntry = last7[last7.length - 1];

    let tonightCue = 'Acretin night';
    if (todayEntry.pm === 'acretin') {
      tonightCue = 'Logged: Acretin applied';
    } else if (todayEntry.pm === 'rest') {
      tonightCue = 'Logged: Rest / barrier night';
    } else if (weekNum <= 4 && yesterday && yesterday.pm === 'acretin') {
      tonightCue = 'Suggested: Rest night (applied yesterday)';
    } else if (weekNum <= 2 && acretinLast7 >= 2) {
      tonightCue = 'Suggested: Rest night (2/wk target hit)';
    }

    return { weekNum, daysSince, phaseLabel, targetPerWeek, cadenceText, last7, acretinLast7, todayEntry, tonightCue };
  }

  // ---- Server Sync ----
  async function loadRitualsFromServer({ silent = true } = {}) {
    try {
      const resp = await fetch('/api/daily?ns=rituals', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store'
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      applyRitualsServerData(data, { silent });
      return true;
    } catch (e) {
      ritualsState.syncMode = 'local';
      ritualsState.lastError = String(e.message || e);
      return false;
    }
  }

  function applyRitualsServerData(payload, { silent = true } = {}) {
    if (!payload || typeof payload !== 'object') return;
    if (window.axisPendingRitualsMutation) return;

    if (payload.needsMigration) {
      ritualsState.syncMode = 'migration';
      ritualsState.lastError = 'Run setup.sql to sync across devices';
      if (!silent) renderRitualsView();
      return;
    }

    if (payload.state && payload.persisted) {
      const serverTs = payload.state.updatedAt ? new Date(payload.state.updatedAt).getTime() : 0;
      const localTs = ritualsState.data.updatedAt ? new Date(ritualsState.data.updatedAt).getTime() : 0;
      if (!localTs || serverTs >= localTs) {
        ritualsState.data = mergeState(defaultState(), payload.state);
        persistLocalState();
      }
      ritualsState.syncMode = 'server';
      ritualsState.lastError = '';
    } else {
      ritualsState.syncMode = 'server';
      ritualsState.lastError = '';
    }

    const pageEl = document.getElementById('module-rituals');
    if (pageEl && pageEl.classList.contains('active')) {
      renderRitualsView();
    }
    if (typeof refreshCoreRitualsStrip === 'function') {
      refreshCoreRitualsStrip();
    }
  }

  let saveDebounce = null;
  function queueSaveRituals() {
    ritualsState.data.updatedAt = new Date().toISOString();
    persistLocalState();
    if (typeof refreshCoreRitualsStrip === 'function') {
      refreshCoreRitualsStrip();
    }
    window.axisPendingRitualsMutation = true;
    clearTimeout(saveDebounce);
    saveDebounce = setTimeout(async () => {
      try {
        const resp = await fetch('/api/daily', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ns: 'rituals', state: ritualsState.data })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        if (data.needsMigration) {
          ritualsState.syncMode = 'migration';
        } else {
          ritualsState.syncMode = 'server';
          ritualsState.lastError = '';
        }
      } catch (e) {
        ritualsState.syncMode = 'local';
        ritualsState.lastError = String(e.message || e);
      } finally {
        window.axisPendingRitualsMutation = false;
        const badge = document.getElementById('rituals-sync-label');
        if (badge) badge.textContent = syncBadgeText();
      }
    }, 280);
  }

  function syncBadgeText() {
    if (ritualsState.syncMode === 'server') return 'SERVER SYNC';
    if (ritualsState.syncMode === 'migration') return 'LOCAL // RUN SETUP.SQL';
    return 'LOCAL';
  }

  // ---- Audio & Block Timer ----
  function playChime(freq = 720, dur = 0.14) {
    try {
      ritualsState.audioCtx = ritualsState.audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = ritualsState.audioCtx.createOscillator();
      const g = ritualsState.audioCtx.createGain();
      o.frequency.value = freq;
      o.connect(g);
      g.connect(ritualsState.audioCtx.destination);
      g.gain.setValueAtTime(0.09, ritualsState.audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ritualsState.audioCtx.currentTime + dur);
      o.start();
      o.stop(ritualsState.audioCtx.currentTime + dur);
    } catch {}
  }

  function fmtClock(sec) {
    const s = Math.max(0, Math.ceil(sec));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  function stopTimer() {
    ritualsState.timerRunning = false;
    if (ritualsState.timerInterval) {
      clearInterval(ritualsState.timerInterval);
      ritualsState.timerInterval = null;
    }
  }

  function updateTimerDom() {
    const clockEl = document.getElementById('ritual-timer-clock');
    const btnEl = document.getElementById('ritual-timer-start');
    const breathEl = document.getElementById('ritual-breath-cue');
    if (clockEl) clockEl.textContent = fmtClock(ritualsState.timerRem);
    if (btnEl) {
      btnEl.textContent = ritualsState.timerRunning ? 'PAUSE' : (ritualsState.timerRem <= 0 ? 'RESTART' : 'START');
    }
    if (breathEl) {
      const blocks = getBodyBlocks();
      const active = blocks[ritualsState.activeBlockIdx];
      if (active && active.id === 'reset_9090' && ritualsState.timerRunning) {
        const cyc = ritualsState.breathTick % 14;
        if (cyc < 4) breathEl.textContent = `INHALE (${(4 - cyc).toFixed(0)}s)`;
        else if (cyc < 12) breathEl.textContent = `EXHALE — DROP RIBS (${(12 - cyc).toFixed(0)}s)`;
        else breathEl.textContent = `PAUSE (${(14 - cyc).toFixed(0)}s)`;
      } else if (active && active.id === 'reset_9090') {
        breathEl.textContent = '4s IN • 8s EXHALE • 2s PAUSE';
      } else {
        breathEl.textContent = '';
      }
    }
  }

  function toggleTimer() {
    const blocks = getBodyBlocks();
    const active = blocks[ritualsState.activeBlockIdx] || blocks[0];
    if (ritualsState.timerRem <= 0) ritualsState.timerRem = active.seconds;

    if (ritualsState.timerRunning) {
      stopTimer();
      updateTimerDom();
      return;
    }

    ritualsState.timerRunning = true;
    playChime(660, 0.09);
    ritualsState.timerInterval = setInterval(() => {
      ritualsState.timerRem -= 0.25;
      ritualsState.breathTick += 0.25;
      if (ritualsState.timerRem <= 0) {
        ritualsState.timerRem = 0;
        stopTimer();
        playChime(880, 0.28);
      }
      updateTimerDom();
    }, 250);
    updateTimerDom();
  }

  function resetTimer() {
    const blocks = getBodyBlocks();
    const active = blocks[ritualsState.activeBlockIdx] || blocks[0];
    stopTimer();
    ritualsState.timerRem = active.seconds;
    ritualsState.breathTick = 0;
    updateTimerDom();
  }

  // ---- Actions ----
  function getTodayBodyDoneSet() {
    const key = cairoDayKey(0);
    const entry = ritualsState.data.bodyWorkDays?.[key];
    return new Set(Array.isArray(entry?.doneIds) ? entry.doneIds : []);
  }

  function toggleBodyBlockDone(blockId) {
    const key = cairoDayKey(0);
    const done = getTodayBodyDoneSet();
    if (done.has(blockId)) done.delete(blockId);
    else done.add(blockId);
    ritualsState.data.bodyWorkDays[key] = {
      doneIds: [...done],
      mode: ritualsState.data.dayMode,
      updatedAt: new Date().toISOString()
    };
    queueSaveRituals();
    renderRitualsView();
  }

  function clearTodayBodyDone() {
    const key = cairoDayKey(0);
    ritualsState.data.bodyWorkDays[key] = {
      doneIds: [],
      mode: ritualsState.data.dayMode,
      updatedAt: new Date().toISOString()
    };
    queueSaveRituals();
    renderRitualsView();
  }

  function setDayMode(mode) {
    ritualsState.data.dayMode = mode === 'B' ? 'B' : 'A';
    ritualsState.activeSubIdx = 0;
    ritualsState.showInlineVideo = false;
    const blocks = getBodyBlocks();
    stopTimer();
    ritualsState.timerRem = (blocks[ritualsState.activeBlockIdx] || blocks[0]).seconds;
    queueSaveRituals();
    renderRitualsView();
  }

  function selectBodyBlock(idx, subIdx = 0) {
    const blocks = getBodyBlocks();
    ritualsState.activeBlockIdx = Math.max(0, Math.min(blocks.length - 1, Number(idx) || 0));
    ritualsState.activeSubIdx = Number(subIdx) || 0;
    ritualsState.showInlineVideo = false;
    stopTimer();
    ritualsState.timerRem = blocks[ritualsState.activeBlockIdx].seconds;
    ritualsState.breathTick = 0;
    renderRitualsView();
  }

  function toggleInlineVideo(flag) {
    ritualsState.showInlineVideo = !!flag;
    renderRitualsView();
  }

  function toggleFaceAmSpf() {
    const key = cairoDayKey(0);
    const cur = ritualsState.data.face.days[key] || { amSpf: false, pm: '' };
    ritualsState.data.face.days[key] = {
      ...cur,
      amSpf: !cur.amSpf,
      updatedAt: new Date().toISOString()
    };
    queueSaveRituals();
    renderRitualsView();
  }

  function setFacePmMode(mode) {
    const key = cairoDayKey(0);
    const cur = ritualsState.data.face.days[key] || { amSpf: false, pm: '' };
    const nextPm = cur.pm === mode ? '' : mode;
    ritualsState.data.face.days[key] = {
      ...cur,
      pm: nextPm,
      updatedAt: new Date().toISOString()
    };
    queueSaveRituals();
    renderRitualsView();
  }

  function setFaceStartDate(val) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(val || ''))) return;
    ritualsState.data.face.startDate = val;
    queueSaveRituals();
    renderRitualsView();
  }

  function toggleFaceAzelaic() {
    ritualsState.data.face.azelaicActive = !ritualsState.data.face.azelaicActive;
    queueSaveRituals();
    renderRitualsView();
  }

  function toggleFaceGuide() {
    ritualsState.faceGuideOpen = !ritualsState.faceGuideOpen;
    renderRitualsView();
  }

  // ---- Unified Daily Rituals (core_todos where task_kind === 'ritual') ----
  function getCoreRitualTodos() {
    if (typeof coreDataState === 'undefined' || !Array.isArray(coreDataState.todos)) return [];
    return coreDataState.todos.filter(t => String(t.task_kind || 'task') === 'ritual');
  }

  function renderCoreRitualsCardInnerHTML() {
    const rituals = getCoreRitualTodos();
    const done = rituals.filter(r => r.is_done).length;
    const listHtml = typeof renderTodoListHTML === 'function'
      ? renderTodoListHTML(rituals)
      : '<div class="axis-quiet-note">No daily rituals yet.</div>';
    return { done, total: rituals.length, listHtml };
  }

  function syncCoreRitualsSection() {
    const listEl = document.getElementById('rituals-core-list');
    const countEl = document.getElementById('rituals-core-count');
    if (!listEl || !countEl) return;
    const { done, total, listHtml } = renderCoreRitualsCardInnerHTML();
    listEl.innerHTML = listHtml;
    countEl.textContent = `${done}/${total}`;
  }

  async function handleQuickRitualAdd(e) {
    e.preventDefault();
    const input = document.getElementById('rituals-quick-add-input');
    const title = String(input?.value || '').trim();
    if (!title) return;
    if (input) input.value = '';

    const tempId = `temp-ritual-${Date.now()}`;
    const today = cairoDayKey(0);
    const optimisticRow = {
      id: tempId,
      title,
      is_done: false,
      is_daily: true,
      points: 1,
      points_auto: 1,
      task_kind: 'ritual',
      mode: 'desk',
      impact: 1,
      resistance: 1,
      depth: 0,
      must_win: false,
      done_definition: '',
      status: 'committed',
      last_reset_key: today,
      completed_day_key: null,
      pending: true
    };

    if (typeof coreDataState !== 'undefined' && Array.isArray(coreDataState.todos)) {
      coreDataState.todos = [optimisticRow, ...coreDataState.todos];
      if (typeof persistCoreDataSnapshot === 'function') persistCoreDataSnapshot();
      syncCoreRitualsSection();
      if (typeof refreshCoreRitualsStrip === 'function') refreshCoreRitualsStrip();
    }

    window.axisPendingCoreMutation = true;
    try {
      const resp = await fetch('/api/coredata', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'todo-add',
          title,
          isDaily: true,
          taskKind: 'ritual',
          points: 1
        })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      if (typeof coreDataState !== 'undefined' && Array.isArray(coreDataState.todos)) {
        coreDataState.todos = coreDataState.todos.map(t =>
          t.id === tempId ? { ...(data.row || optimisticRow), pending: false } : t
        );
        if (typeof persistCoreDataSnapshot === 'function') persistCoreDataSnapshot();
      }
      if (data.daily && typeof applyDailyServerRow === 'function') {
        applyDailyServerRow(data.daily, { silent: true });
      }
      syncCoreRitualsSection();
      if (typeof refreshCoreRitualsStrip === 'function') refreshCoreRitualsStrip();
    } catch (err) {
      if (typeof coreDataState !== 'undefined' && Array.isArray(coreDataState.todos)) {
        coreDataState.todos = coreDataState.todos.filter(t => t.id !== tempId);
        if (typeof persistCoreDataSnapshot === 'function') persistCoreDataSnapshot();
      }
      if (input) input.value = title;
      syncCoreRitualsSection();
      if (typeof refreshCoreRitualsStrip === 'function') refreshCoreRitualsStrip();
      console.warn('Quick ritual add failed:', err.message);
    } finally {
      window.axisPendingCoreMutation = false;
    }
  }

  function getRitualsSummary() {
    const blocks = getBodyBlocks().filter(b => b.daily);
    const doneSet = getTodayBodyDoneSet();
    const bodyDone = blocks.filter(b => doneSet.has(b.id)).length;
    const faceMeta = computeFaceRampMeta();
    return {
      bodyDone,
      bodyTotal: blocks.length,
      gymDay: isGymDayToday(),
      amSpf: !!faceMeta.todayEntry.amSpf,
      pmFace: faceMeta.todayEntry.pm || '',
      faceTonightCue: faceMeta.tonightCue
    };
  }

  // ---- Render ----
  function renderVideoHTML(sub) {
    const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(sub.vid)}`;
    const thumbUrl = `https://i.ytimg.com/vi/${encodeURIComponent(sub.vid)}/hqdefault.jpg`;
    const embedUrl = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(sub.vid)}?rel=0`;
    const canEmbed = location.protocol === 'http:' || location.protocol === 'https:';

    if (ritualsState.showInlineVideo && canEmbed) {
      return `
        <div class="ritual-video-frame">
          <iframe
            src="${embedUrl}"
            title="${escapeRitualHtml(sub.videoTitle)}"
            referrerpolicy="strict-origin-when-cross-origin"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowfullscreen
          ></iframe>
        </div>
        <div class="row flex-wrap" style="justify-content: space-between; gap: 8px; margin-top: 8px;">
          <div class="text-sm" style="min-width: 0;">
            <strong class="text-main">${escapeRitualHtml(sub.videoTitle)}</strong>
            <span class="text-muted"> — ${escapeRitualHtml(sub.channel)}</span>
          </div>
          <div class="row" style="gap: 6px;">
            <button type="button" class="tactical-btn tactical-btn-sm" onclick="window.axisRituals.toggleVideo(false)">Thumbnail</button>
            <a href="${watchUrl}" target="_blank" rel="noopener noreferrer" class="tactical-btn tactical-btn-sm tactical-btn-primary">YouTube ↗</a>
          </div>
        </div>
      `;
    }

    return `
      <div class="ritual-thumb-wrap" onclick="${canEmbed ? 'window.axisRituals.toggleVideo(true)' : `window.open('${watchUrl}','_blank','noopener')`}">
        <img src="${thumbUrl}" alt="${escapeRitualHtml(sub.videoTitle)}" loading="lazy" />
        <div class="ritual-thumb-overlay">
          <span class="ritual-play-pill">▶ PLAY DEMO</span>
          <span class="ritual-thumb-caption">${escapeRitualHtml(sub.channel)} — ${escapeRitualHtml(sub.videoTitle)}</span>
        </div>
      </div>
      <div class="row flex-wrap" style="justify-content: space-between; gap: 8px; margin-top: 8px;">
        <span class="text-sm text-muted" style="flex: 1; min-width: 180px;">${escapeRitualHtml(sub.focus)}</span>
        <div class="row" style="gap: 6px;">
          ${sub.bonusVid ? `<a href="https://www.youtube.com/watch?v=${encodeURIComponent(sub.bonusVid)}" target="_blank" rel="noopener noreferrer" class="tactical-btn tactical-btn-sm">${escapeRitualHtml(sub.bonusLabel || 'Deep Dive ↗')}</a>` : ''}
          <a href="${watchUrl}" target="_blank" rel="noopener noreferrer" class="tactical-btn tactical-btn-sm">YouTube ↗</a>
        </div>
      </div>
    `;
  }

  function renderRitualsView() {
    const container = document.getElementById('module-rituals');
    if (!container) return;

    const blocks = getBodyBlocks();
    const active = blocks[ritualsState.activeBlockIdx] || blocks[0];
    const sub = active.subMoves[ritualsState.activeSubIdx] || active.subMoves[0];
    const doneSet = getTodayBodyDoneSet();
    const gymDay = isGymDayToday();

    const dailyBlocks = blocks.filter(b => b.daily);
    const doneCount = dailyBlocks.filter(b => doneSet.has(b.id)).length;
    const faceMeta = computeFaceRampMeta();
    const coreRituals = renderCoreRitualsCardInnerHTML();

    container.innerHTML = `
      <div class="cockpit-header">
        <span>RITUALS</span>
        <div class="row flex-wrap" style="gap: 8px; align-items: center;">
          <span class="badge ${gymDay ? 'badge-warning' : 'badge-optimal'}">${gymDay ? 'GYM DAY // 10m CORE' : 'OFF-GYM // FULL 20m'}</span>
          <span id="rituals-sync-label" class="text-sm text-muted font-mono">${syncBadgeText()}</span>
        </div>
      </div>

      <!-- SECTION 1: DAILY CHECKLIST RITUALS (UNIFIED WITH CORE & TELEGRAM /ritual) -->
      <section class="cockpit-card stack stack-md">
        <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 10px;">
          <div class="stack" style="gap: 2px;">
            <span class="axis-section-overline">Daily Rituals • Synced With Telegram /ritual</span>
            <div class="text-sm text-muted">Repeating daily anchors (creatine, sunlight, custom habits). Resets every morning at 6 AM.</div>
          </div>
          <span id="rituals-core-count" class="badge badge-cyan font-mono">${coreRituals.done}/${coreRituals.total}</span>
        </div>
        <form class="axis-quick-add" onsubmit="window.axisRituals.addCoreRitual(event)">
          <input id="rituals-quick-add-input" class="tactical-input" autocomplete="off" placeholder="Add a daily ritual (e.g. Creatine 5g, Morning sunlight) — hit Enter" />
          <button type="submit" class="tactical-btn tactical-btn-primary" style="flex-shrink: 0;">Add Ritual</button>
        </form>
        <div id="rituals-core-list" class="axis-task-list" style="gap: 8px;">${coreRituals.listHtml}</div>
      </section>

      <!-- SECTION 2: DAILY BODY WORK (BUILD & CORRECT) -->
      <section class="cockpit-card stack stack-md">
        <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 10px;">
          <div class="stack" style="gap: 2px;">
            <span class="axis-section-overline">Daily Body Work • Build &amp; Correct</span>
            <div class="text-sm text-muted">Right-Hip IR • APT • Medial Winging • Fascia • Engine — zero gym gear</div>
          </div>
          <div class="row flex-wrap" style="gap: 6px; align-items: center;">
            <button type="button" class="tactical-btn tactical-btn-sm ${ritualsState.data.dayMode === 'A' ? 'active' : ''}" onclick="window.axisRituals.setDayMode('A')">Day A: L-Sit</button>
            <button type="button" class="tactical-btn tactical-btn-sm ${ritualsState.data.dayMode === 'B' ? 'active' : ''}" onclick="window.axisRituals.setDayMode('B')">Day B: Iso + Carry</button>
            <span class="badge badge-accent font-mono">${doneCount}/${dailyBlocks.length}</span>
          </div>
        </div>

        <div class="rituals-grid">
          <!-- LEFT: 6 Clean Blocks -->
          <div class="stack" style="gap: 8px;">
            ${blocks.map((b, i) => {
              const isDone = doneSet.has(b.id);
              const isSelected = i === ritualsState.activeBlockIdx;
              const gymTag = b.gymCore ? 'GYM CORE' : (b.daily ? 'OFF-DAY BUILD' : '2× / WK');
              return `
                <div class="ritual-block-card ${isSelected ? 'is-selected' : ''} ${isDone ? 'is-done' : ''}" onclick="window.axisRituals.selectBlock(${i})">
                  <button
                    type="button"
                    class="ritual-check-btn ${isDone ? 'checked' : ''}"
                    aria-label="Toggle ${escapeRitualHtml(b.title)}"
                    onclick="event.stopPropagation(); window.axisRituals.toggleDone('${b.id}')"
                  >${isDone ? '✓' : ''}</button>
                  <div class="stack" style="gap: 3px; flex: 1; min-width: 0;">
                    <div class="row" style="justify-content: space-between; gap: 8px;">
                      <span class="font-mono text-sm" style="color: var(--hud-violet); font-weight: 600;">${b.num} • ${b.timeLabel}</span>
                      <span class="font-mono text-muted" style="font-size: 0.68rem;">${gymTag}</span>
                    </div>
                    <div class="text-main" style="font-weight: 600; font-size: 0.9rem; line-height: 1.3;">${escapeRitualHtml(b.title)}</div>
                    <div class="text-sm text-muted text-truncate">${escapeRitualHtml(b.builds)}</div>
                  </div>
                </div>
              `;
            }).join('')}
            <div class="row" style="justify-content: flex-end; margin-top: 2px;">
              <button type="button" class="tactical-btn tactical-btn-sm" onclick="window.axisRituals.clearToday()">Reset today</button>
            </div>
          </div>

          <!-- RIGHT: Real Video Player + Cues + Timer -->
          <div class="cockpit-card-flat stack" style="padding: 16px; gap: 14px;">
            <div class="row flex-wrap" style="justify-content: space-between; align-items: flex-start; gap: 8px;">
              <div class="stack" style="gap: 3px; min-width: 0;">
                <span class="font-mono text-sm" style="color: var(--hud-violet);">${active.num} / 06 • ${active.timeLabel} • ${escapeRitualHtml(active.prop)}</span>
                <div class="text-main" style="font-weight: 700; font-size: 1rem;">${escapeRitualHtml(active.title)}</div>
              </div>
              ${active.subMoves.length > 1 ? `
                <div class="row flex-wrap" style="gap: 6px;">
                  ${active.subMoves.map((m, idx) => `
                    <button type="button" class="tactical-btn tactical-btn-sm ${idx === ritualsState.activeSubIdx ? 'active' : ''}" onclick="window.axisRituals.selectBlock(${ritualsState.activeBlockIdx}, ${idx})">▶ ${escapeRitualHtml(m.name)}</button>
                  `).join('')}
                </div>
              ` : ''}
            </div>

            <div>${renderVideoHTML(sub)}</div>

            <div class="grid grid-cols-1 md-grid-cols-2" style="gap: 10px;">
              <div class="ritual-meta-box">
                <span class="axis-section-overline" style="color: var(--hud-violet);">Corrects</span>
                <div class="text-sm text-main" style="margin-top: 4px;">${escapeRitualHtml(active.corrects)}</div>
              </div>
              <div class="ritual-meta-box">
                <span class="axis-section-overline" style="color: var(--hud-optimal);">Builds</span>
                <div class="text-sm text-main" style="margin-top: 4px;">${escapeRitualHtml(active.builds)}</div>
              </div>
            </div>

            <div class="grid grid-cols-1 md-grid-cols-2" style="gap: 10px;">
              <div class="ritual-meta-box">
                <span class="axis-section-overline">Execution</span>
                <ul class="ritual-cue-list">
                  ${active.cues.map(c => `<li>${escapeRitualHtml(c)}</li>`).join('')}
                </ul>
              </div>
              <div class="ritual-meta-box stack" style="gap: 10px; justify-content: space-between;">
                <div>
                  <span class="axis-section-overline">Dosage</span>
                  <div class="text-sm text-main" style="margin-top: 4px;">${escapeRitualHtml(active.dosage)}</div>
                </div>
                <div>
                  <span class="axis-section-overline">Guardrail</span>
                  <div class="text-sm text-muted" style="margin-top: 4px;">${escapeRitualHtml(active.guardrail)}</div>
                </div>
              </div>
            </div>

            <!-- Built-in Block Timer -->
            <div class="ritual-timer-bar">
              <div class="row" style="gap: 12px; align-items: center;">
                <div id="ritual-timer-clock" class="font-mono" style="font-size: 1.45rem; font-weight: 700; letter-spacing: 0.02em;">${fmtClock(ritualsState.timerRem)}</div>
                <div class="stack" style="gap: 2px;">
                  <span class="font-mono text-muted" style="font-size: 0.68rem;">${active.id === 'shadow_engine' ? 'ROUND TIMER (3:00)' : `BLOCK ${active.num} TIMER`}</span>
                  <span id="ritual-breath-cue" class="font-mono" style="font-size: 0.72rem; color: var(--hud-violet);">${active.id === 'reset_9090' ? '4s IN • 8s EXHALE • 2s PAUSE' : ''}</span>
                </div>
              </div>
              <div class="row" style="gap: 6px;">
                <button id="ritual-timer-start" type="button" class="tactical-btn tactical-btn-sm tactical-btn-primary" onclick="window.axisRituals.toggleTimer()">${ritualsState.timerRunning ? 'PAUSE' : 'START'}</button>
                <button type="button" class="tactical-btn tactical-btn-sm" onclick="window.axisRituals.resetTimer()">RESET</button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- SECTION 2: FACE RITUAL — ACRETIN 0.025% -->
      <section class="cockpit-card stack stack-md">
        <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 10px;">
          <div class="stack" style="gap: 3px;">
            <div class="row flex-wrap" style="gap: 8px; align-items: center;">
              <span class="axis-section-overline">Face Ritual • ${escapeRitualHtml(ritualsState.data.face.product)}</span>
              <span class="badge badge-accent font-mono">${faceMeta.phaseLabel}</span>
            </div>
            <div class="text-sm text-muted">Week ${faceMeta.weekNum} • ${faceMeta.cadenceText} • <strong class="text-main">${faceMeta.tonightCue}</strong></div>
          </div>
          <div class="row flex-wrap" style="gap: 8px; align-items: center;">
            <label class="row text-sm text-muted font-mono" style="gap: 6px; align-items: center;">
              <span>Start</span>
              <input type="date" class="tactical-input" style="padding: 6px 10px; font-size: 0.75rem; width: auto;" value="${escapeRitualHtml(ritualsState.data.face.startDate)}" onchange="window.axisRituals.setFaceStart(this.value)" />
            </label>
            <button type="button" class="tactical-btn tactical-btn-sm" onclick="window.axisRituals.toggleFaceGuide()">${ritualsState.faceGuideOpen ? 'Hide Guide' : 'Protocol & Rules'}</button>
          </div>
        </div>

        <!-- One-Tap Today Check-Ins -->
        <div class="grid grid-cols-1 md-grid-cols-3" style="gap: 10px;">
          <button type="button" class="ritual-face-toggle ${faceMeta.todayEntry.amSpf ? 'is-on' : ''}" onclick="window.axisRituals.toggleAmSpf()">
            <div class="row" style="justify-content: space-between; width: 100%;">
              <span class="font-mono text-sm" style="color: var(--hud-violet);">AM • MORNING</span>
              <span class="font-mono text-sm" style="color: ${faceMeta.todayEntry.amSpf ? 'var(--hud-optimal)' : 'var(--text-muted)'}; font-weight: 600;">${faceMeta.todayEntry.amSpf ? '✓ DONE' : 'TAP'}</span>
            </div>
            <div class="text-main" style="font-weight: 600; font-size: 0.9rem; text-align: left;">Water Rinse + Tinted SPF</div>
            <div class="text-sm text-muted" style="text-align: left;">${ritualsState.data.face.azelaicActive ? 'Azelaic acid active before SPF' : 'Acretin only right now — SPF non-negotiable'}</div>
          </button>

          <button type="button" class="ritual-face-toggle ${faceMeta.todayEntry.pm === 'acretin' ? 'is-on' : ''}" onclick="window.axisRituals.setFacePm('acretin')">
            <div class="row" style="justify-content: space-between; width: 100%;">
              <span class="font-mono text-sm" style="color: var(--hud-violet);">PM • TRETINOIN</span>
              <span class="font-mono text-sm" style="color: ${faceMeta.todayEntry.pm === 'acretin' ? 'var(--hud-violet)' : 'var(--text-muted)'}; font-weight: 600;">${faceMeta.todayEntry.pm === 'acretin' ? '✓ APPLIED' : `${faceMeta.acretinLast7}/${faceMeta.targetPerWeek} THIS WK`}</span>
            </div>
            <div class="text-main" style="font-weight: 600; font-size: 0.9rem; text-align: left;">Acretin 0.025% (Pea-Sized)</div>
            <div class="text-sm text-muted" style="text-align: left;">Dry 15m → moisturizer → pea-sized → moisturizer</div>
          </button>

          <button type="button" class="ritual-face-toggle ${faceMeta.todayEntry.pm === 'rest' ? 'is-rest' : ''}" onclick="window.axisRituals.setFacePm('rest')">
            <div class="row" style="justify-content: space-between; width: 100%;">
              <span class="font-mono text-sm" style="color: var(--hud-optimal);">PM • BARRIER</span>
              <span class="font-mono text-sm" style="color: ${faceMeta.todayEntry.pm === 'rest' ? 'var(--hud-optimal)' : 'var(--text-muted)'}; font-weight: 600;">${faceMeta.todayEntry.pm === 'rest' ? '✓ REST' : 'TAP'}</span>
            </div>
            <div class="text-main" style="font-weight: 600; font-size: 0.9rem; text-align: left;">Rest / Moisturizer Night</div>
            <div class="text-sm text-muted" style="text-align: left;">Cleanse + light moisturizer only (skip if stinging)</div>
          </button>
        </div>

        <!-- 7-Day Cadence Strip -->
        <div class="ritual-week-strip">
          ${faceMeta.last7.map(d => `
            <div class="ritual-day-pill ${d.isToday ? 'is-today' : ''}">
              <span class="font-mono" style="font-size: 0.68rem; color: var(--text-muted);">${d.shortDay}</span>
              <span class="font-mono" style="font-size: 0.72rem; font-weight: 700; color: ${d.pm === 'acretin' ? 'var(--hud-violet)' : d.pm === 'rest' ? 'var(--hud-optimal)' : 'var(--text-muted)'};">
                ${d.pm === 'acretin' ? 'TRET' : d.pm === 'rest' ? 'REST' : '—'}
              </span>
              <span class="font-mono" style="font-size: 0.64rem; color: ${d.amSpf ? 'var(--hud-optimal)' : 'var(--text-muted)'};">${d.amSpf ? 'SPF ✓' : 'SPF ·'}</span>
            </div>
          `).join('')}
        </div>

        ${ritualsState.faceGuideOpen ? `
          <div class="grid grid-cols-1 md-grid-cols-3" style="gap: 10px; padding-top: 6px; border-top: 1px solid var(--line-soft);">
            <div class="ritual-meta-box">
              <span class="axis-section-overline" style="color: var(--hud-violet);">Night Sandwich Steps</span>
              <ul class="ritual-cue-list">
                <li>Double cleanse, pat dry, wait <strong>~15 min</strong> until zero dampness.</li>
                <li>Thin layer of light moisturizer (gel/lotion for oily skin).</li>
                <li><strong>Pea-sized Acretin 0.025%</strong> for whole face (nose bridge/tip OK; avoid nostril creases, mouth corners &amp; eyelids).</li>
                <li>Thin moisturizer on top while ramping up.</li>
              </ul>
            </div>
            <div class="ritual-meta-box">
              <span class="axis-section-overline">Ramp-Up &amp; What's Normal</span>
              <ul class="ritual-cue-list">
                <li><strong>Wk 1–2:</strong> 2 nights/wk with rest nights between.</li>
                <li><strong>Wk 3–4:</strong> Every other night → nightly if calm.</li>
                <li>Stay at 0.025% for <strong>2–3 months</strong> before stepping up.</li>
                <li>Normal: yogurt cream smell, mild peeling (wk 2–4), purge (wk 4–8).</li>
              </ul>
            </div>
            <div class="ritual-meta-box stack" style="gap: 8px; justify-content: space-between;">
              <div>
                <span class="axis-section-overline" style="color: var(--hud-critical);">Avoid &amp; Back Off</span>
                <ul class="ritual-cue-list">
                  <li>No scrubs, exfoliating acids, or benzoyl peroxide on tret nights.</li>
                  <li>No hair removal on treated area while ramping up.</li>
                  <li>Stinging, red, or flaking badly? Skip a few nights &amp; moisturize.</li>
                </ul>
              </div>
              <label class="row text-sm text-muted" style="gap: 8px; cursor: pointer; align-items: center;">
                <input type="checkbox" ${ritualsState.data.face.azelaicActive ? 'checked' : ''} onchange="window.axisRituals.toggleAzelaic()" />
                <span>Azelaic acid added in AM (once skin settles)</span>
              </label>
            </div>
          </div>
        ` : ''}
      </section>
    `;
  }

  function initRituals() {
    renderRitualsView();
    loadRitualsFromServer({ silent: true });
  }

  function refreshRitualsView() {
    renderRitualsView();
  }

  // Expose globally matching AXIS conventions
  window.initRituals = initRituals;
  window.refreshRitualsView = refreshRitualsView;
  window.loadRitualsFromServer = loadRitualsFromServer;
  window.applyRitualsServerData = applyRitualsServerData;
  window.axisRituals = {
    selectBlock: selectBodyBlock,
    toggleDone: toggleBodyBlockDone,
    clearToday: clearTodayBodyDone,
    setDayMode,
    toggleVideo: toggleInlineVideo,
    toggleTimer,
    resetTimer,
    toggleAmSpf: toggleFaceAmSpf,
    setFacePm: setFacePmMode,
    setFaceStart: setFaceStartDate,
    toggleAzelaic: toggleFaceAzelaic,
    toggleFaceGuide,
    addCoreRitual: handleQuickRitualAdd,
    syncCoreRituals: syncCoreRitualsSection,
    getSummary: getRitualsSummary
  };
})();
