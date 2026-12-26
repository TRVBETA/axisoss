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
      neck: {
        level: 1,
        days: {}
      },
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
      neck: {
        level: Math.max(1, Math.min(6, Math.round(Number(src.neck?.level || base.neck.level || 1)) || 1)),
        days: (src.neck?.days && typeof src.neck.days === 'object') ? { ...src.neck.days } : { ...base.neck.days }
      },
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
    neckGuideOpen: false,
    neckCopyNotice: '',
    // Body Work block timer
    timerRunning: false,
    timerRem: 180,
    timerInterval: null,
    breathTick: 0,
    // Neck Tempo Pacer + Rest timer
    neckPacerRunning: false,
    neckPacerMode: 'tempo', // 'tempo' | 'rest'
    neckPacerTick: 0,
    neckPacerRep: 1,
    neckPacerRestRem: 60,
    neckPacerLastPhase: '',
    neckPacerInterval: null,
    audioCtx: null
  };

  const NECK_LADDER = [
    {
      level: 1,
      name: 'Groove & Base Tempo',
      tempo: '2-1-4',
      lift: 2,
      pause: 1,
      lower: 4,
      sets: 2,
      reps: 15,
      repRange: '12–15',
      loadKg: 0,
      loadLabel: 'Bodyweight (0 kg)',
      unlockRule: '3 clean sessions at 2×15 (2-1-4) across all 4 directions',
      summary: 'Build tendon tolerance and clean chin-tuck alignment in gravity positions.'
    },
    {
      level: 2,
      name: 'Pause & Volume Build',
      tempo: '2-2-4',
      lift: 2,
      pause: 2,
      lower: 4,
      sets: 3,
      reps: 15,
      repRange: '12–15',
      loadKg: 0,
      loadLabel: 'Bodyweight (0 kg)',
      unlockRule: '3 clean sessions at 3×15 (2-2-4) across all 4 directions',
      summary: 'Add a 3rd working set and hold a strict 2-second peak pause at top.'
    },
    {
      level: 3,
      name: 'Slow Eccentric (6s Lower)',
      tempo: '2-2-6',
      lift: 2,
      pause: 2,
      lower: 6,
      sets: 3,
      reps: 15,
      repRange: '12–15',
      loadKg: 0,
      loadLabel: 'Bodyweight (0 kg)',
      unlockRule: '3 clean sessions at 3×15 (2-2-6) — 10s per rep under tension',
      summary: 'Lengthen every lowering phase to a full 6 seconds before touching external weight.'
    },
    {
      level: 4,
      name: 'First External Load (~1 kg)',
      tempo: '2-1-4',
      lift: 2,
      pause: 1,
      lower: 4,
      sets: 3,
      reps: 12,
      repRange: '10–12',
      loadKg: 1,
      loadLabel: '~1 kg (Towel / Backpack)',
      unlockRule: '3 clean sessions at 3×12 with ~1 kg load at 2-1-4 tempo',
      summary: 'Fold a bath towel over a 1L bottle or light backpack (~1 kg) held gently in place.'
    },
    {
      level: 5,
      name: 'Loaded Slow Eccentric (~1 kg)',
      tempo: '2-2-6',
      lift: 2,
      pause: 2,
      lower: 6,
      sets: 3,
      reps: 15,
      repRange: '12–15',
      loadKg: 1,
      loadLabel: '~1 kg (Towel / Backpack)',
      unlockRule: '3 clean sessions at 3×15 with ~1 kg at full 2-2-6 tempo',
      summary: 'Combine ~1 kg external load with a brutal 6-second controlled eccentric.'
    },
    {
      level: 6,
      name: 'Heavy Armor (~2–3 kg)',
      tempo: '2-2-6',
      lift: 2,
      pause: 2,
      lower: 6,
      sets: 3,
      reps: 15,
      repRange: '12–15',
      loadKg: 2.5,
      loadLabel: '~2–3 kg (Towel / Backpack)',
      unlockRule: 'Mastery tier — add +0.5–1 kg every 3–4 weeks while keeping smooth tempo',
      summary: 'Dense neck thickness & resilience while keeping jaw completely soft.'
    }
  ];

  const NECK_DIRECTIONS = [
    {
      id: 'flexion',
      label: 'Flexion',
      pos: 'Supine (on back)',
      cue: 'Head off bed edge. Tuck chin slightly first, curl chin toward sternum — never jut chin up.'
    },
    {
      id: 'extension',
      label: 'Extension',
      pos: 'Prone (face down)',
      cue: 'Head off bed edge. Lift back of head smoothly to neutral/slight extension — never jam neck back.'
    },
    {
      id: 'side_l',
      label: 'Side Bend (L)',
      pos: 'Right side-lying',
      cue: 'Head suspended cleanly. Draw LEFT ear straight toward left shoulder without twisting nose.'
    },
    {
      id: 'side_r',
      label: 'Side Bend (R)',
      pos: 'Left side-lying',
      cue: 'Head suspended cleanly. Draw RIGHT ear straight toward right shoulder — keep jaw loose.'
    }
  ];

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
      title: 'Day A Armor: Floor L-Sit Holds',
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
          name: '4-Way Neck Form Ref',
          vid: 'KFV01Ieas4g',
          channel: 'LPS Athletic',
          videoTitle: 'How to 4 Way Manual Neck',
          focus: 'Track your 3×/wk 6-level gravity Neck Ladder in the dedicated section right below.'
        }
      ],
      cues: [
        'Floor L-Sit: Hands beside hips on floor or two equal book stacks, elbows LOCKED, push shoulders hard DOWN away from ears.',
        'Progress foot-assisted tuck → full knee tuck → 1-leg → 90° straight-leg L-sit; accumulate 45–60s total.',
        'Run the dedicated 6-Level Neck Training Ladder below 3×/wk on non-consecutive days.'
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
          },
          {
            name: 'AM Spiral & Arm Whips',
            vid: 'FhOrCVrUKm4',
            startSec: 56,
            channel: 'Oscar Patel (Cut: 0:56 & 6:04)',
            videoTitle: 'Morning Fascia Flow — Spinal Twists (0:56) & Arm Whips (6:04)',
            focus: 'Keep ONLY 0:56 (heel-to-spine twists/rebound) & 6:04 (diagonal arm whips) — skip 4:47 facial part (Neck Ladder covers it).',
            bonusVid: 'FhOrCVrUKm4',
            bonusStartSec: 364,
            bonusLabel: 'Arm Whips (6:04) ↗'
          }
        ],
        cues: [
          'Roll (1 min): Barefoot over a tennis ball or frozen bottle (30s/foot) from heel to toes while exhaling.',
          'Pogos (2 min): Align BOTH feet straight ahead. Micro-bend knees, bounce quietly 3–5 cm off balls of feet (2 × 45s).',
          'Optional AM Flow (+2 min): Loose heel-to-spine twists (0:56) + diagonal arm whips with straight feet (6:04), tongue resting light on palate. Skip the 4:47 facial drill.'
        ],
        dosage: '3 min daily (or 5 min in the morning with Spiral Twists + Arm Whips).',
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

  // ---- Neck Training 6-Level Ladder Logic ----
  function getNeckLevelObj(levelNum) {
    const idx = Math.max(1, Math.min(6, Math.round(Number(levelNum || 1)) || 1)) - 1;
    return NECK_LADDER[idx] || NECK_LADDER[0];
  }

  function computeNeckMeta() {
    const neck = ritualsState.data.neck || { level: 1, days: {} };
    const levelObj = getNeckLevelObj(neck.level);
    const daysMap = neck.days || {};
    const todayKey = cairoDayKey(0);

    const last7 = [];
    for (let i = -6; i <= 0; i++) {
      const key = cairoDayKey(i);
      const dObj = new Date(`${key}T12:00:00+02:00`);
      const entry = daysMap[key];
      const dirs = Array.isArray(entry?.dirs) ? entry.dirs : [];
      const done = !!(entry?.completed || dirs.length >= 4);
      const partial = !done && dirs.length > 0;
      last7.push({
        key,
        shortDay: DAY_NAMES[dObj.getDay()],
        isToday: i === 0,
        done,
        partial,
        dirCount: dirs.length,
        level: entry?.level || levelObj.level
      });
    }

    const sessionsLast7 = last7.filter(d => d.done).length;
    const yesterday = last7[last7.length - 2];
    const todayRaw = daysMap[todayKey] || null;
    const todayDirs = new Set(Array.isArray(todayRaw?.dirs) ? todayRaw.dirs : []);
    const todayComplete = !!(todayRaw?.completed || todayDirs.size >= 4);

    // Count completed sessions logged at current level (or higher) toward 3-session unlock
    const sessionsAtLevel = Object.values(daysMap).filter(
      (d) => d && (d.completed || (Array.isArray(d.dirs) && d.dirs.length >= 4)) && Number(d.level || 1) === levelObj.level
    ).length;
    const readyToAdvance = levelObj.level < 6 && sessionsAtLevel >= 3;

    let todayCue = 'Today: Neck session ready (3×/wk)';
    if (todayComplete) {
      todayCue = `Completed today • L${todayRaw?.level || levelObj.level} (${todayRaw?.sets || levelObj.sets}×${todayRaw?.reps || levelObj.reps} @ ${todayRaw?.tempo || levelObj.tempo})`;
    } else if (todayDirs.size > 0) {
      todayCue = `In progress: ${todayDirs.size}/4 directions logged today`;
    } else if (yesterday && yesterday.done) {
      todayCue = 'Suggested: Recovery day (trained yesterday — aim 48h rest)';
    } else if (sessionsLast7 >= 3) {
      todayCue = 'Weekly 3/3 target hit — recovery day';
    }

    const activeSets = Number(todayRaw?.sets || levelObj.sets);
    const activeReps = Number(todayRaw?.reps || levelObj.reps);
    const activeLoad = todayRaw?.loadKg != null ? Number(todayRaw.loadKg) : levelObj.loadKg;

    return {
      levelObj,
      sessionsAtLevel,
      readyToAdvance,
      last7,
      sessionsLast7,
      todayDirs,
      todayComplete,
      todayCue,
      activeSets,
      activeReps,
      activeLoad
    };
  }

  function stopNeckPacer() {
    ritualsState.neckPacerRunning = false;
    if (ritualsState.neckPacerInterval) {
      clearInterval(ritualsState.neckPacerInterval);
      ritualsState.neckPacerInterval = null;
    }
  }

  function updateNeckPacerDom() {
    const phaseEl = document.getElementById('neck-pacer-phase');
    const repEl = document.getElementById('neck-pacer-rep');
    const barEl = document.getElementById('neck-pacer-bar');
    const btnEl = document.getElementById('neck-pacer-start');
    if (!phaseEl) return;

    const meta = computeNeckMeta();
    const lv = meta.levelObj;

    if (ritualsState.neckPacerMode === 'rest') {
      const rem = Math.max(0, Math.ceil(ritualsState.neckPacerRestRem));
      phaseEl.textContent = rem > 0 ? `REST • ${rem}s` : 'REST DONE — NEXT SET';
      phaseEl.style.color = 'var(--hud-optimal)';
      if (repEl) repEl.textContent = '60s between sets';
      if (barEl) barEl.style.width = `${Math.max(0, Math.min(100, ((60 - rem) / 60) * 100))}%`;
      if (btnEl) btnEl.textContent = ritualsState.neckPacerRunning ? 'PAUSE' : 'START TEMPO';
      return;
    }

    const cycleLen = lv.lift + lv.pause + lv.lower;
    if (!ritualsState.neckPacerRunning && ritualsState.neckPacerTick === 0) {
      phaseEl.textContent = `TEMPO ${lv.tempo} (${lv.lift}s LIFT · ${lv.pause}s PAUSE · ${lv.lower}s LOWER)`;
      phaseEl.style.color = 'var(--hud-violet)';
      if (repEl) repEl.textContent = `Rep 0 / ${meta.activeReps}`;
      if (barEl) barEl.style.width = '0%';
      if (btnEl) btnEl.textContent = 'START TEMPO';
      return;
    }

    const t = ritualsState.neckPacerTick % cycleLen;
    let label = '';
    let color = 'var(--hud-violet)';
    if (t < lv.lift) {
      label = `LIFT SMOOTH (${Math.ceil(lv.lift - t)}s)`;
      color = 'var(--hud-violet)';
    } else if (t < lv.lift + lv.pause) {
      label = `PAUSE AT TOP (${Math.ceil(lv.lift + lv.pause - t)}s)`;
      color = 'var(--hud-optimal)';
    } else {
      label = `LOWER SLOW (${Math.ceil(cycleLen - t)}s)`;
      color = 'var(--text-main)';
    }

    phaseEl.textContent = label;
    phaseEl.style.color = color;
    if (repEl) repEl.textContent = `Rep ${ritualsState.neckPacerRep} / ${meta.activeReps}`;
    if (barEl) barEl.style.width = `${Math.min(100, (t / cycleLen) * 100)}%`;
    if (btnEl) btnEl.textContent = ritualsState.neckPacerRunning ? 'PAUSE' : 'RESUME';
  }

  function toggleNeckPacer() {
    if (ritualsState.neckPacerRunning && ritualsState.neckPacerMode === 'tempo') {
      stopNeckPacer();
      updateNeckPacerDom();
      return;
    }
    stopNeckPacer();
    ritualsState.neckPacerMode = 'tempo';
    ritualsState.neckPacerRunning = true;
    if (ritualsState.neckPacerTick === 0) {
      ritualsState.neckPacerRep = 1;
      ritualsState.neckPacerLastPhase = 'lift';
      playChime(740, 0.1);
    }
    const meta = computeNeckMeta();
    const lv = meta.levelObj;
    const cycleLen = lv.lift + lv.pause + lv.lower;
    const targetReps = meta.activeReps;

    ritualsState.neckPacerInterval = setInterval(() => {
      ritualsState.neckPacerTick += 0.25;
      const repIndex = Math.floor(ritualsState.neckPacerTick / cycleLen) + 1;
      if (repIndex > targetReps) {
        stopNeckPacer();
        ritualsState.neckPacerTick = 0;
        ritualsState.neckPacerRep = targetReps;
        playChime(880, 0.26);
        updateNeckPacerDom();
        return;
      }
      ritualsState.neckPacerRep = repIndex;
      const t = ritualsState.neckPacerTick % cycleLen;
      const phase = t < lv.lift ? 'lift' : (t < lv.lift + lv.pause ? 'pause' : 'lower');
      if (phase !== ritualsState.neckPacerLastPhase) {
        ritualsState.neckPacerLastPhase = phase;
        if (phase === 'lift') playChime(740, 0.09);
        else if (phase === 'pause') playChime(580, 0.07);
        else playChime(430, 0.09);
      }
      updateNeckPacerDom();
    }, 250);
    updateNeckPacerDom();
  }

  function startNeckRest() {
    stopNeckPacer();
    ritualsState.neckPacerMode = 'rest';
    ritualsState.neckPacerRestRem = 60;
    ritualsState.neckPacerRunning = true;
    playChime(520, 0.09);
    ritualsState.neckPacerInterval = setInterval(() => {
      ritualsState.neckPacerRestRem -= 0.25;
      if (ritualsState.neckPacerRestRem <= 0) {
        ritualsState.neckPacerRestRem = 0;
        stopNeckPacer();
        playChime(860, 0.26);
      }
      updateNeckPacerDom();
    }, 250);
    updateNeckPacerDom();
  }

  function resetNeckPacer() {
    stopNeckPacer();
    ritualsState.neckPacerMode = 'tempo';
    ritualsState.neckPacerTick = 0;
    ritualsState.neckPacerRep = 1;
    ritualsState.neckPacerRestRem = 60;
    ritualsState.neckPacerLastPhase = '';
    updateNeckPacerDom();
  }

  function setNeckLevel(levelNum) {
    const clean = Math.max(1, Math.min(6, Math.round(Number(levelNum || 1)) || 1));
    if (!ritualsState.data.neck) ritualsState.data.neck = { level: 1, days: {} };
    ritualsState.data.neck.level = clean;
    resetNeckPacer();
    queueSaveRituals();
    renderRitualsView();
  }

  function ensureTodayNeckEntry() {
    const key = cairoDayKey(0);
    if (!ritualsState.data.neck) ritualsState.data.neck = { level: 1, days: {} };
    if (!ritualsState.data.neck.days) ritualsState.data.neck.days = {};
    const lv = getNeckLevelObj(ritualsState.data.neck.level);
    if (!ritualsState.data.neck.days[key]) {
      ritualsState.data.neck.days[key] = {
        dirs: [],
        level: lv.level,
        sets: lv.sets,
        reps: lv.reps,
        tempo: lv.tempo,
        loadKg: lv.loadKg,
        completed: false,
        updatedAt: new Date().toISOString()
      };
    }
    return { key, entry: ritualsState.data.neck.days[key], lv };
  }

  function toggleNeckDir(dirId) {
    const { key, entry, lv } = ensureTodayNeckEntry();
    const set = new Set(Array.isArray(entry.dirs) ? entry.dirs : []);
    if (set.has(dirId)) set.delete(dirId);
    else set.add(dirId);
    entry.dirs = [...set];
    entry.level = lv.level;
    entry.tempo = lv.tempo;
    entry.completed = entry.dirs.length >= 4;
    entry.updatedAt = new Date().toISOString();
    if (entry.dirs.length === 0) {
      delete ritualsState.data.neck.days[key];
    }
    queueSaveRituals();
    renderRitualsView();
  }

  function toggleNeckCompleteToday() {
    const { key, entry, lv } = ensureTodayNeckEntry();
    const allDirs = NECK_DIRECTIONS.map(d => d.id);
    if (entry.completed || (entry.dirs || []).length >= 4) {
      delete ritualsState.data.neck.days[key];
    } else {
      entry.dirs = allDirs;
      entry.level = lv.level;
      entry.tempo = lv.tempo;
      entry.completed = true;
      entry.updatedAt = new Date().toISOString();
    }
    queueSaveRituals();
    renderRitualsView();
  }

  function updateNeckTodayField(field, rawVal) {
    const { entry, lv } = ensureTodayNeckEntry();
    if (field === 'sets') entry.sets = Math.max(1, Math.min(6, parseInt(rawVal, 10) || lv.sets));
    if (field === 'reps') entry.reps = Math.max(1, Math.min(40, parseInt(rawVal, 10) || lv.reps));
    if (field === 'loadKg') entry.loadKg = Math.max(0, Math.min(20, Number(rawVal) || 0));
    entry.level = lv.level;
    entry.tempo = lv.tempo;
    entry.updatedAt = new Date().toISOString();
    queueSaveRituals();
    updateNeckPacerDom();
  }

  function toggleNeckGuide() {
    ritualsState.neckGuideOpen = !ritualsState.neckGuideOpen;
    renderRitualsView();
  }

  async function copyNeckWhatsappLog() {
    const meta = computeNeckMeta();
    const lv = meta.levelObj;
    const dirsText = meta.todayDirs.size === 4 || meta.todayDirs.size === 0
      ? 'Flex+Ext+Side L/R'
      : NECK_DIRECTIONS.filter(d => meta.todayDirs.has(d.id)).map(d => d.label).join('+');
    const logLine = `Neck L${lv.level} (${lv.name}) | ${meta.activeSets}x${meta.activeReps} @ ${lv.tempo} | ${meta.activeLoad}kg | ${dirsText}`;
    try {
      await navigator.clipboard.writeText(logLine);
      ritualsState.neckCopyNotice = 'Copied!';
      renderRitualsView();
      setTimeout(() => {
        ritualsState.neckCopyNotice = '';
        const btn = document.getElementById('neck-copy-btn');
        if (btn) btn.textContent = 'Copy Log';
      }, 1800);
    } catch {}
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
    notifyCoreRitualsUpdated();
  }

  function notifyCoreRitualsUpdated() {
    if (typeof renderTasksSectionOnly === 'function') {
      renderTasksSectionOnly();
    } else if (typeof refreshCoreRitualsStrip === 'function') {
      refreshCoreRitualsStrip();
    }
  }

  let saveDebounce = null;
  function queueSaveRituals() {
    ritualsState.data.updatedAt = new Date().toISOString();
    persistLocalState();
    notifyCoreRitualsUpdated();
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
    const neckMeta = computeNeckMeta();
    return {
      bodyDone,
      bodyTotal: blocks.length,
      gymDay: isGymDayToday(),
      neckLevel: neckMeta.levelObj.level,
      neckWeek: neckMeta.sessionsLast7,
      neckDoneToday: neckMeta.todayComplete,
      amSpf: !!faceMeta.todayEntry.amSpf,
      pmFace: faceMeta.todayEntry.pm || '',
      faceTonightCue: faceMeta.tonightCue
    };
  }

  function getDailyChecklist() {
    const blocks = getBodyBlocks().filter(b => b.daily);
    const doneSet = getTodayBodyDoneSet();
    const bodyDone = blocks.filter(b => doneSet.has(b.id)).length;
    const bodyTotal = blocks.length;
    const bodyComplete = bodyTotal > 0 && bodyDone >= bodyTotal;

    const neckMeta = computeNeckMeta();
    const neckDirsCount = neckMeta.todayDirs.size;
    const neckComplete = !!neckMeta.todayComplete;

    const faceMeta = computeFaceRampMeta();
    const amSpf = !!faceMeta.todayEntry.amSpf;
    const pmFace = faceMeta.todayEntry.pm || '';
    const pmDone = pmFace === 'acretin' || pmFace === 'rest';
    const faceComplete = amSpf && pmDone;
    let faceStatus = 'SPF · PM pending';
    if (amSpf && pmFace === 'acretin') faceStatus = 'SPF ✓ · Acretin';
    else if (amSpf && pmFace === 'rest') faceStatus = 'SPF ✓ · Recovery';
    else if (amSpf) faceStatus = 'SPF ✓ · PM pending';
    else if (pmFace === 'acretin') faceStatus = 'AM SPF · Acretin ✓';
    else if (pmFace === 'rest') faceStatus = 'AM SPF · Recovery ✓';

    return [
      {
        key: 'body',
        section: 'body',
        title: 'Body Work',
        done: bodyComplete,
        partial: !bodyComplete && bodyDone > 0,
        status: bodyComplete ? 'Done' : `${bodyDone}/${bodyTotal} blocks`,
        detail: isGymDayToday() ? 'Gym day · 10m core' : 'Off-gym · 20m full'
      },
      {
        key: 'neck',
        section: 'neck',
        title: 'Neck Training',
        done: neckComplete,
        partial: !neckComplete && neckDirsCount > 0,
        status: neckComplete ? 'Done' : `Level ${neckMeta.levelObj.level} · ${neckDirsCount}/4`,
        detail: `${neckMeta.sessionsLast7}/3 this wk`
      },
      {
        key: 'face',
        section: 'face',
        title: 'Face · Acretin',
        done: faceComplete,
        partial: !faceComplete && (amSpf || pmDone),
        status: faceStatus,
        detail: faceMeta.tonightCue
      }
    ];
  }

  function quickToggleRitual(key) {
    if (key === 'body') {
      const blocks = getBodyBlocks().filter(b => b.daily);
      const doneSet = getTodayBodyDoneSet();
      const allDone = blocks.length > 0 && blocks.every(b => doneSet.has(b.id));
      if (allDone) {
        clearTodayBodyDone();
      } else {
        const dayKey = cairoDayKey(0);
        const nextDone = new Set(doneSet);
        blocks.forEach(b => nextDone.add(b.id));
        ritualsState.data.bodyWorkDays[dayKey] = {
          doneIds: [...nextDone],
          mode: ritualsState.data.dayMode,
          updatedAt: new Date().toISOString()
        };
        queueSaveRituals();
        renderRitualsView();
      }
      return;
    }
    if (key === 'neck') {
      toggleNeckCompleteToday();
      return;
    }
    if (key === 'face') {
      const dayKey = cairoDayKey(0);
      const faceMeta = computeFaceRampMeta();
      const cur = ritualsState.data.face.days[dayKey] || { amSpf: false, pm: '' };
      if (!cur.amSpf) {
        ritualsState.data.face.days[dayKey] = { ...cur, amSpf: true, updatedAt: new Date().toISOString() };
      } else if (!cur.pm) {
        const suggestRest = String(faceMeta.tonightCue || '').toLowerCase().includes('rest');
        ritualsState.data.face.days[dayKey] = { ...cur, pm: suggestRest ? 'rest' : 'acretin', updatedAt: new Date().toISOString() };
      } else {
        ritualsState.data.face.days[dayKey] = { amSpf: false, pm: '', updatedAt: new Date().toISOString() };
      }
      queueSaveRituals();
      renderRitualsView();
    }
  }

  function openRitualsSection(section) {
    if (typeof switchModule === 'function') {
      switchModule('rituals');
    }
    if (section) {
      requestAnimationFrame(() => {
        const el = document.getElementById(`rituals-section-${section}`);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  // ---- Render ----
  function renderVideoHTML(sub) {
    const startSec = Number(sub.startSec || 0);
    const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(sub.vid)}${startSec > 0 ? `&t=${startSec}s` : ''}`;
    const thumbUrl = `https://i.ytimg.com/vi/${encodeURIComponent(sub.vid)}/hqdefault.jpg`;
    const embedUrl = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(sub.vid)}?rel=0${startSec > 0 ? `&start=${startSec}` : ''}`;
    const bonusStartSec = Number(sub.bonusStartSec || 0);
    const bonusUrl = sub.bonusVid
      ? `https://www.youtube.com/watch?v=${encodeURIComponent(sub.bonusVid)}${bonusStartSec > 0 ? `&t=${bonusStartSec}s` : ''}`
      : '';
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
            ${bonusUrl ? `<a href="${bonusUrl}" target="_blank" rel="noopener noreferrer" class="tactical-btn tactical-btn-sm">${escapeRitualHtml(sub.bonusLabel || 'Jump ↗')}</a>` : ''}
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
          <span class="ritual-play-pill">${startSec > 0 ? `▶ PLAY FROM ${Math.floor(startSec / 60)}:${String(startSec % 60).padStart(2, '0')}` : '▶ PLAY DEMO'}</span>
          <span class="ritual-thumb-caption">${escapeRitualHtml(sub.channel)} — ${escapeRitualHtml(sub.videoTitle)}</span>
        </div>
      </div>
      <div class="row flex-wrap" style="justify-content: space-between; gap: 8px; margin-top: 8px;">
        <span class="text-sm text-muted" style="flex: 1; min-width: 180px;">${escapeRitualHtml(sub.focus)}</span>
        <div class="row" style="gap: 6px;">
          ${bonusUrl ? `<a href="${bonusUrl}" target="_blank" rel="noopener noreferrer" class="tactical-btn tactical-btn-sm">${escapeRitualHtml(sub.bonusLabel || 'Deep Dive ↗')}</a>` : ''}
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
    const neckMeta = computeNeckMeta();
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
      <section id="rituals-section-body" class="cockpit-card stack stack-md">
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

      <!-- SECTION 3: NECK TRAINING LADDER (6-LEVEL HOME PROGRAM, 3×/WK) -->
      <section id="rituals-section-neck" class="cockpit-card stack stack-md">
        <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 10px;">
          <div class="stack" style="gap: 3px;">
            <div class="row flex-wrap" style="gap: 8px; align-items: center;">
              <span class="axis-section-overline">Neck Training Ladder • 3× / Week</span>
              <span class="badge badge-accent font-mono">LEVEL ${neckMeta.levelObj.level} / 6 • ${escapeRitualHtml(neckMeta.levelObj.tempo)}</span>
              <span class="badge ${neckMeta.sessionsLast7 >= 3 ? 'badge-optimal' : 'badge-cyan'} font-mono">${neckMeta.sessionsLast7}/3 THIS WK</span>
            </div>
            <div class="text-sm text-muted">
              <strong class="text-main">${escapeRitualHtml(neckMeta.levelObj.name)}</strong> • ${escapeRitualHtml(neckMeta.levelObj.loadLabel)} • ${escapeRitualHtml(neckMeta.todayCue)}
            </div>
          </div>
          <div class="row flex-wrap" style="gap: 6px; align-items: center;">
            ${neckMeta.readyToAdvance ? `
              <button type="button" class="tactical-btn tactical-btn-sm tactical-btn-primary" onclick="window.axisRituals.setNeckLevel(${neckMeta.levelObj.level + 1})">Advance → L${neckMeta.levelObj.level + 1}</button>
            ` : ''}
            <button id="neck-copy-btn" type="button" class="tactical-btn tactical-btn-sm" onclick="window.axisRituals.copyNeckLog()">${ritualsState.neckCopyNotice || 'Copy Log'}</button>
            <button type="button" class="tactical-btn tactical-btn-sm" onclick="window.axisRituals.toggleNeckGuide()">${ritualsState.neckGuideOpen ? 'Hide Ladder' : '6-Level Ladder'}</button>
          </div>
        </div>

        <!-- 6-Level Progression Strip -->
        <div class="neck-level-strip">
          ${NECK_LADDER.map((lv) => {
            const isActive = lv.level === neckMeta.levelObj.level;
            const isPast = lv.level < neckMeta.levelObj.level;
            return `
              <button
                type="button"
                class="neck-level-pill ${isActive ? 'is-active' : ''} ${isPast ? 'is-past' : ''}"
                onclick="window.axisRituals.setNeckLevel(${lv.level})"
                title="${escapeRitualHtml(`L${lv.level}: ${lv.name} — ${lv.sets}×${lv.repRange} @ ${lv.tempo}, ${lv.loadLabel}`)}"
              >
                <span class="font-mono" style="font-size: 0.72rem; font-weight: 700;">L${lv.level}</span>
                <span class="font-mono" style="font-size: 0.62rem; opacity: 0.85;">${lv.tempo}</span>
                <span style="font-size: 0.62rem; opacity: 0.72;">${lv.loadKg === 0 ? 'BW' : `${lv.loadKg}kg`}</span>
              </button>
            `;
          }).join('')}
        </div>

        <!-- Live Tempo Pacer + Session Prescription -->
        <div class="neck-pacer-bar">
          <div class="stack" style="gap: 6px; flex: 1; min-width: 220px;">
            <div class="row" style="justify-content: space-between; align-items: center; gap: 10px;">
              <span id="neck-pacer-phase" class="font-mono" style="font-size: 0.8rem; font-weight: 700; color: var(--hud-violet);">
                TEMPO ${neckMeta.levelObj.tempo} (${neckMeta.levelObj.lift}s LIFT · ${neckMeta.levelObj.pause}s PAUSE · ${neckMeta.levelObj.lower}s LOWER)
              </span>
              <span id="neck-pacer-rep" class="font-mono text-muted" style="font-size: 0.72rem;">Rep 0 / ${neckMeta.activeReps}</span>
            </div>
            <div class="neck-pacer-track">
              <div id="neck-pacer-bar" class="neck-pacer-fill"></div>
            </div>
          </div>
          <div class="row flex-wrap" style="gap: 6px; align-items: center;">
            <button id="neck-pacer-start" type="button" class="tactical-btn tactical-btn-sm tactical-btn-primary" onclick="window.axisRituals.toggleNeckPacer()">START TEMPO</button>
            <button type="button" class="tactical-btn tactical-btn-sm" onclick="window.axisRituals.startNeckRest()">60s REST</button>
            <button type="button" class="tactical-btn tactical-btn-sm" onclick="window.axisRituals.resetNeckPacer()">RESET</button>
          </div>
        </div>

        <!-- 4-Direction Gravity Check-In Tiles -->
        <div class="grid grid-cols-1 md-grid-cols-4" style="gap: 10px;">
          ${NECK_DIRECTIONS.map((dir) => {
            const checked = neckMeta.todayDirs.has(dir.id);
            return `
              <button type="button" class="ritual-face-toggle ${checked ? 'is-on' : ''}" onclick="window.axisRituals.toggleNeckDir('${dir.id}')">
                <div class="row" style="justify-content: space-between; width: 100%; align-items: center;">
                  <span class="font-mono text-sm" style="color: var(--hud-violet);">${escapeRitualHtml(dir.label.toUpperCase())}</span>
                  <span class="font-mono text-sm" style="color: ${checked ? 'var(--hud-optimal)' : 'var(--text-muted)'}; font-weight: 700;">${checked ? '✓ DONE' : 'TAP'}</span>
                </div>
                <div class="text-main" style="font-weight: 600; font-size: 0.84rem; text-align: left;">${escapeRitualHtml(dir.pos)}</div>
                <div class="text-sm text-muted" style="text-align: left; line-height: 1.4;">${escapeRitualHtml(dir.cue)}</div>
              </button>
            `;
          }).join('')}
        </div>

        <!-- Compact Inline Sets / Reps / Load + Quick Complete -->
        <div class="neck-log-row">
          <div class="row flex-wrap" style="gap: 10px; align-items: center;">
            <label class="row text-sm text-muted font-mono" style="gap: 5px; align-items: center;">
              <span>Sets</span>
              <input type="number" min="1" max="6" class="tactical-input neck-mini-num" value="${neckMeta.activeSets}" onchange="window.axisRituals.updateNeckField('sets', this.value)" />
            </label>
            <label class="row text-sm text-muted font-mono" style="gap: 5px; align-items: center;">
              <span>Reps</span>
              <input type="number" min="1" max="40" class="tactical-input neck-mini-num" value="${neckMeta.activeReps}" onchange="window.axisRituals.updateNeckField('reps', this.value)" />
            </label>
            <label class="row text-sm text-muted font-mono" style="gap: 5px; align-items: center;">
              <span>Load (kg)</span>
              <input type="number" min="0" max="20" step="0.5" class="tactical-input neck-mini-num" value="${neckMeta.activeLoad}" onchange="window.axisRituals.updateNeckField('loadKg', this.value)" />
            </label>
            <span class="font-mono text-muted" style="font-size: 0.7rem;">
              L${neckMeta.levelObj.level} unlock: ${Math.min(3, neckMeta.sessionsAtLevel)}/3 sessions
            </span>
          </div>
          <button
            type="button"
            class="tactical-btn tactical-btn-sm ${neckMeta.todayComplete ? 'active' : 'tactical-btn-primary'}"
            onclick="window.axisRituals.toggleNeckComplete()"
          >${neckMeta.todayComplete ? '✓ Logged Today' : 'Complete All 4'}</button>
        </div>

        <!-- 7-Day Neck Cadence Strip -->
        <div class="ritual-week-strip">
          ${neckMeta.last7.map((d) => `
            <div class="ritual-day-pill ${d.isToday ? 'is-today' : ''}">
              <span class="font-mono" style="font-size: 0.68rem; color: var(--text-muted);">${d.shortDay}</span>
              <span class="font-mono" style="font-size: 0.72rem; font-weight: 700; color: ${d.done ? 'var(--hud-optimal)' : d.partial ? 'var(--hud-violet)' : 'var(--text-muted)'};">
                ${d.done ? `L${d.level} ✓` : d.partial ? `${d.dirCount}/4` : '—'}
              </span>
            </div>
          `).join('')}
        </div>

        ${ritualsState.neckGuideOpen ? `
          <div class="grid grid-cols-1 md-grid-cols-2" style="gap: 10px; padding-top: 8px; border-top: 1px solid var(--line-soft);">
            <div class="ritual-meta-box">
              <span class="axis-section-overline" style="color: var(--hud-violet);">Full 6-Level Progression</span>
              <ul class="ritual-cue-list">
                ${NECK_LADDER.map((lv) => `
                  <li><strong>L${lv.level} (${escapeRitualHtml(lv.name)}):</strong> ${lv.sets}×${lv.repRange} @ <code>${lv.tempo}</code> • ${escapeRitualHtml(lv.loadLabel)}</li>
                `).join('')}
              </ul>
            </div>
            <div class="ritual-meta-box stack" style="gap: 8px; justify-content: space-between;">
              <div>
                <span class="axis-section-overline" style="color: var(--hud-critical);">Jaw &amp; Spine Guardrails</span>
                <ul class="ritual-cue-list">
                  <li><strong>Teeth slightly apart, tongue on palate</strong> — never clench your jaw while lifting.</li>
                  <li><strong>48h recovery:</strong> run 3 non-consecutive days/week (e.g. Sun / Tue / Thu or Mon / Wed / Fri).</li>
                  <li>Move smoothly through controlled range — zero jerking, zero sharp pain or dizziness.</li>
                  <li>Only add ~1 kg (L4) after mastering full 6-second lowers at Level 3.</li>
                </ul>
              </div>
              <div class="text-sm text-muted">Active goal: <strong class="text-main">${escapeRitualHtml(neckMeta.levelObj.unlockRule)}</strong></div>
            </div>
          </div>
        ` : ''}
      </section>

      <!-- SECTION 4: FACE RITUAL — ACRETIN 0.025% -->
      <section id="rituals-section-face" class="cockpit-card stack stack-md">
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
    setNeckLevel,
    toggleNeckDir,
    toggleNeckComplete: toggleNeckCompleteToday,
    updateNeckField: updateNeckTodayField,
    toggleNeckPacer,
    startNeckRest,
    resetNeckPacer,
    toggleNeckGuide,
    copyNeckLog: copyNeckWhatsappLog,
    addCoreRitual: handleQuickRitualAdd,
    syncCoreRituals: syncCoreRitualsSection,
    getSummary: getRitualsSummary,
    getDailyChecklist,
    quickToggle: quickToggleRitual,
    openSection: openRitualsSection
  };
})();
