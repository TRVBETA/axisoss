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
    // Body Work Hero Phase Pacer
    timerRunning: false,
    pacerStepIdx: 0,
    pacerStepRem: 0,
    pacerCompleted: false,
    pacerLastCountdownSec: -1,
    timerInterval: null,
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

  // ---- Deterministic Phase Script Builders (exact stretch / contraction / hold / rest) ----
  function makeTempoSteps({ sets, reps, sides = null, phases, restSec = 30, prepSec = 5, switchSec = 12 }) {
    const out = [{ phase: 'GET READY', kind: 'prep', sec: prepSec, meta: 'SETUP', cue: 'Lock your stance, soft jaw, nasal breath.' }];
    const sideList = Array.isArray(sides) && sides.length ? sides : [null];
    for (let s = 1; s <= sets; s++) {
      for (let si = 0; si < sideList.length; si++) {
        const side = sideList[si];
        for (let r = 1; r <= reps; r++) {
          const meta = side ? `SET ${s}/${sets} • ${side} • REP ${r}/${reps}` : `SET ${s}/${sets} • REP ${r}/${reps}`;
          for (const p of phases) {
            out.push({ phase: p.phase, kind: p.kind, sec: p.sec, meta, cue: p.cue });
          }
        }
        if (si < sideList.length - 1 && switchSec > 0) {
          out.push({ phase: 'SWITCH SIDES', kind: 'rest', sec: switchSec, meta: `SET ${s}/${sets} • TRANSITION`, cue: `Switch to ${sideList[si + 1]} cleanly.` });
        }
      }
      if (s < sets && restSec > 0) {
        out.push({ phase: 'REST', kind: 'rest', sec: restSec, meta: `AFTER SET ${s}/${sets}`, cue: 'Shake loose, breathe strictly through your nose.' });
      }
    }
    return out;
  }

  function makeHoldSteps({ sets, holdSec, restSec, holdLabel, holdCue, prepSec = 5, sideSequence = null, rampSec = 0 }) {
    const out = [{ phase: 'GET READY', kind: 'prep', sec: prepSec, meta: 'SETUP', cue: 'Set posture before tension starts.' }];
    if (Array.isArray(sideSequence) && sideSequence.length) {
      for (let s = 1; s <= sets; s++) {
        sideSequence.forEach((side, idx) => {
          out.push({ phase: `${holdLabel} — ${side.label}`, kind: 'work', sec: holdSec, meta: `SET ${s}/${sets} • ${side.label}`, cue: side.cue || holdCue });
          if (idx < sideSequence.length - 1) {
            out.push({ phase: 'SWITCH SIDES', kind: 'rest', sec: 10, meta: `SET ${s}/${sets}`, cue: `Switch to ${sideSequence[idx + 1].label}.` });
          }
        });
        if (s < sets && restSec > 0) {
          out.push({ phase: 'REST', kind: 'rest', sec: restSec, meta: `AFTER SET ${s}/${sets}`, cue: 'Recover nasal breathing.' });
        }
      }
      return out;
    }
    for (let s = 1; s <= sets; s++) {
      if (rampSec > 0) {
        out.push({ phase: 'RAMP TENSION', kind: 'prep', sec: rampSec, meta: `SET ${s}/${sets}`, cue: 'Take slack out smoothly before max effort.' });
      }
      out.push({ phase: holdLabel, kind: 'hold', sec: holdSec, meta: `SET ${s}/${sets}`, cue: holdCue });
      if (s < sets && restSec > 0) {
        out.push({ phase: 'REST', kind: 'rest', sec: restSec, meta: `AFTER SET ${s}/${sets}`, cue: 'Full recovery so the next hold stays crisp.' });
      }
    }
    return out;
  }

  function makeRightHipIrSteps() {
    const out = [
      { phase: 'SETUP 90/90 (RIGHT BACK)', kind: 'prep', sec: 6, meta: 'RIGHT HIP • ACTIVE IR', cue: 'Right leg in back (90°). Lean torso slightly left so there is ZERO front-hip pinch.' },
      { phase: 'PAILs: PUSH ANKLE DOWN', kind: 'work', sec: 10, meta: 'RIGHT HIP • ISOMETRIC PREP', cue: 'Drive right back ankle gently DOWN into floor at 60–80% effort to wake up IR tissue.' }
    ];
    for (let r = 1; r <= 6; r++) {
      out.push({ phase: 'RAILs: LIFT RIGHT HEEL', kind: 'hold', sec: 5, meta: `RIGHT HIP • REP ${r}/6`, cue: 'Pin right knee hard DOWN — lift right ankle/foot off the floor using your hip internal rotators!' });
      if (r < 6) out.push({ phase: 'RELAX & RESET', kind: 'rest', sec: 3, meta: `RIGHT HIP • REP ${r}/6`, cue: 'Set ankle down softly — keep knee glued.' });
    }
    out.push({ phase: 'SWITCH TO LEFT BACK', kind: 'rest', sec: 12, meta: 'SYMMETRY CHECK', cue: 'Put left leg in back for 3 clean maintenance lift-offs.' });
    for (let r = 1; r <= 3; r++) {
      out.push({ phase: 'RAILs: LIFT LEFT HEEL', kind: 'hold', sec: 5, meta: `LEFT HIP • REP ${r}/3`, cue: 'Pin left knee down, lift left ankle smoothly — soft jaw.' });
      if (r < 3) out.push({ phase: 'RELAX & RESET', kind: 'rest', sec: 3, meta: `LEFT HIP • REP ${r}/3`, cue: 'Breathe through your nose.' });
    }
    return out;
  }

  function getBodyBlocks() {
    const isDayA = ritualsState.data.dayMode !== 'B';
    const armorBlock = isDayA ? {
      id: 'armor_a',
      num: '04',
      daily: true,
      gymCore: false,
      timeLabel: '3 min',
      prop: 'Floor or 2 Book Stacks',
      title: 'Day A Armor: Floor L-Sit Holds',
      corrects: 'Anterior core sag (APT) & shoulder elevation',
      builds: 'Straight-arm scapular depression & deep core compression',
      subMoves: [
        {
          name: 'Floor L-Sit Holds',
          vid: 'cu0fHp8HCDo',
          plate: 'assets/rituals/floor_lsit.jpg',
          channel: 'FitnessFAQs',
          prescription: '4 sets × 12s holds',
          tempoLabel: '12s MAX DEPRESSION',
          restLabel: '30s rest',
          focus: 'Elbows locked, push shoulders hard DOWN away from ears; tuck → 1-leg → full.',
          steps: makeHoldSteps({
            sets: 4,
            holdSec: 12,
            restSec: 30,
            holdLabel: 'L-SIT HOLD',
            holdCue: 'Elbows LOCKED, drive hands through floor, shoulders pressed DOWN, jaw soft.'
          })
        }
      ],
      cues: [
        'Hands beside hips on floor or two equal book stacks, elbows LOCKED, push shoulders hard DOWN away from ears.',
        'Stop every hold while form is crisp (4×12s = 48s quality tension) — never slump into shrugged traps.',
        'Progress: foot-assisted tuck → full knee tuck → 1-leg → 90° straight-leg.'
      ],
      guardrail: 'Never shrug shoulders toward ears or clench teeth while holding compression.'
    } : {
      id: 'armor_b',
      num: '04',
      daily: true,
      gymCore: false,
      timeLabel: '5 min',
      prop: 'Bath Towel + Heavy Backpack',
      title: 'Day B Armor: Towel Max Isos + Suitcase March',
      corrects: 'Lateral pelvic shift & asymmetric right-hip loading',
      builds: 'Max neural tendon strength, traps, grip & anti-tilt obliques',
      subMoves: [
        {
          name: 'Towel Max Iso Pull',
          vid: 'TEH7zoPIJRA',
          plate: 'assets/rituals/towel_iso.jpg',
          channel: 'Mike Dewar | J2FIT',
          prescription: '3 sets × 6s max pull',
          tempoLabel: '1s RAMP → 5s 100% PULL',
          restLabel: '45s rest',
          focus: 'Feet dead straight on folded towel, ribs tucked, pull maximally for 5s without lumbar hyper-arch.',
          steps: makeHoldSteps({
            sets: 3,
            rampSec: 2,
            holdSec: 5,
            restSec: 45,
            holdLabel: 'MAX ISOMETRIC PULL',
            holdCue: 'Feet STRAIGHT AHEAD, ribs down, drive feet into floor & pull 100% smoothly!'
          })
        },
        {
          name: 'Backpack Suitcase March',
          vid: 'FWLIxyvYgTM',
          plate: 'assets/rituals/suitcase_march.svg',
          channel: 'Mission MVMT',
          prescription: '2 sets × 45s / hand',
          tempoLabel: 'SLOW ANTI-LEAN MARCH',
          restLabel: '30s rest',
          focus: 'Heavy book backpack (10–18 kg) in ONE hand; stand tall with zero sideways lean.',
          steps: makeHoldSteps({
            sets: 2,
            holdSec: 45,
            restSec: 30,
            holdLabel: 'SUITCASE MARCH',
            sideSequence: [
              { label: 'RIGHT HAND', cue: 'Stand tall — fire LEFT obliques so torso stays vertical; land right foot straight.' },
              { label: 'LEFT HAND', cue: 'Stand tall — fire RIGHT obliques; slow controlled knee drive.' }
            ]
          })
        }
      ],
      cues: [
        'Towel Iso: Stand on folded towel, FEET STRAIGHT AHEAD & ribs tucked. Ramp 2s → 5s maximal pull × 3 sets.',
        'Suitcase March: Heavy backpack in ONE hand, zero leaning, march slowly 45s/hand × 2.',
        'Watch that right foot — land straight ahead without spinning outward.'
      ],
      guardrail: 'Do not hyper-arch lower back into APT on max pulls or lean sideways during the march.'
    };

    return [
      {
        id: 'fascia_pogo',
        num: '01',
        daily: true,
        gymCore: true,
        timeLabel: '3–5 min',
        prop: 'Tennis Ball + Barefoot Floor',
        title: 'Foot Fascia Shear + Barefoot Pogo Hops',
        corrects: 'Stiff plantar/posterior fascia & clunky out-toed running',
        builds: 'Achilles elastic spring, calf durability & light footwork',
        subMoves: [
          {
            name: 'Plantar Fascia Shear',
            vid: 'P3oBz2S511Y',
            plate: 'assets/rituals/plantar_shear.jpg',
            channel: 'Elite Performance Institute',
            prescription: '45s / foot (1 set)',
            tempoLabel: 'SLOW SHEAR + 5s EXHALE',
            restLabel: '10s switch',
            focus: 'Slow heel-to-toe pressure — pause & exhale 5s on tight spots instead of frantic rolling.',
            steps: makeHoldSteps({
              sets: 1,
              holdSec: 45,
              restSec: 0,
              holdLabel: 'PLANTAR SHEAR',
              sideSequence: [
                { label: 'RIGHT FOOT', cue: 'Slow shear heel to big-toe mound — exhale 5s into tender knots.' },
                { label: 'LEFT FOOT', cue: 'Slow shear heel to big-toe mound — let the arch melt over the ball.' }
              ]
            })
          },
          {
            name: 'Barefoot Pogo Hops',
            vid: '7SIfCcfP4g0',
            plate: 'assets/rituals/pogo_hops.jpg',
            channel: 'The Irish Physio TV',
            prescription: '2 sets × 30s hops',
            tempoLabel: 'CRISP SILENT CONTACTS',
            restLabel: '30s rest',
            focus: 'Both feet DEAD STRAIGHT & parallel, micro-bent knees, silent elastic 3–5 cm bounces.',
            steps: makeHoldSteps({
              sets: 2,
              holdSec: 30,
              restSec: 30,
              holdLabel: 'SILENT POGO HOPS',
              holdCue: 'Feet straight ahead, bounce quietly off balls of feet — quick elastic ground contact!'
            })
          },
          {
            name: 'AM Spiral & Arm Whips',
            vid: 'FhOrCVrUKm4',
            plate: 'assets/rituals/am_spiral.jpg',
            startSec: 56,
            bonusVid: 'FhOrCVrUKm4',
            bonusStartSec: 364,
            bonusLabel: 'Arm Whips (6:04) ↗',
            channel: 'Oscar Patel (0:56 & 6:04)',
            prescription: '2 × 60s optional AM',
            tempoLabel: 'LOOSE ELASTIC FLOW',
            restLabel: '10s transition',
            focus: 'Keep ONLY 0:56 (heel-to-spine twists) & 6:04 (diagonal arm whips) — skip 4:47 facial drill.',
            steps: makeHoldSteps({
              sets: 1,
              holdSec: 60,
              restSec: 0,
              holdLabel: 'AM FASCIA FLOW',
              sideSequence: [
                { label: 'SPINAL TWISTS (0:56)', cue: 'Loose heel-to-spine twists & light rebound — tongue resting light on palate.' },
                { label: 'ARM WHIPS (6:04)', cue: 'Diagonal arm whips with straight planted feet — relaxed shoulders & soft jaw.' }
              ]
            })
          }
        ],
        cues: [
          'Plantar Shear (1.5m): Slow 45s/foot heel-to-toe with long exhales to hydrate fascia.',
          'Pogos (1.5m): 2 × 30s quiet elastic hops (30s rest) — longer sets turn sloppy and lose tendon spring.',
          'Optional AM Flow (+2m): Heel-to-spine twists (0:56) + diagonal arm whips (6:04) with straight feet.'
        ],
        guardrail: 'Stay quiet and springy — never stomp flat-footed or let the right toe spin outward.'
      },
      {
        id: 'hip_atg',
        num: '02',
        daily: true,
        gymCore: true,
        timeLabel: '4.5 min',
        prop: 'Floor (Optional Backpack)',
        title: 'Right-Hip IR Strength + Pelvic-Tucked ATG',
        corrects: 'Weak/stuck right-hip IR (duck foot) & tight APT hip flexors',
        builds: 'Active hip internal rotation strength, knee armor & hip symmetry',
        subMoves: [
          {
            name: '90/90 IR Lift-Offs (Strength)',
            vid: 'QACgiz_vMyM',
            plate: 'assets/rituals/hip_ir_9090.jpg',
            bonusVid: '31FPKiJVO7k',
            bonusLabel: 'Conor Harris ↗',
            channel: 'B4 Fitness',
            prescription: '6×5s Right · 3×5s Left',
            tempoLabel: '10s PAILs → 5s LIFT / 3s REST',
            restLabel: '3s between reps',
            focus: 'NOT a passive stretch — actively lift your right back ankle off the floor to STRENGTHEN hip internal rotators!',
            steps: makeRightHipIrSteps()
          },
          {
            name: 'Standing Closed-Chain IR',
            vid: '31FPKiJVO7k',
            plate: 'assets/rituals/standing_ir.jpg',
            channel: 'Conor Harris',
            prescription: '6 reps × 5s (Right)',
            tempoLabel: '5s LOADED IR / 3s REST',
            restLabel: '3s between reps',
            focus: 'Right foot planted DEAD STRAIGHT (big toe + inner heel glued). Rotate pelvis slightly right over fixed foot.',
            steps: makeTempoSteps({
              sets: 1,
              reps: 6,
              sides: ['RIGHT LEG'],
              prepSec: 5,
              restSec: 0,
              phases: [
                { phase: 'LOAD RIGHT IR (HOLD)', kind: 'hold', sec: 5, cue: 'Keep right big toe & inner heel glued straight — turn belt buckle slightly right, feel outer-front right glute work!' },
                { phase: 'RESET', kind: 'rest', sec: 3, cue: 'Return pelvis neutral without letting foot spin out.' }
              ]
            })
          },
          {
            name: 'ATG Split Squat (3-1-1)',
            vid: '9I06taRrGyI',
            plate: 'assets/rituals/atg_split.jpg',
            channel: 'Ruben Parada',
            prescription: '2 sets × 6 reps / leg',
            tempoLabel: '3s LOWER · 1s PAUSE · 1s UP',
            restLabel: '45s rest',
            focus: 'Front foot straight ahead, slight tailbone tuck (squeeze back glute), 3s deep eccentric stretch.',
            steps: makeTempoSteps({
              sets: 2,
              reps: 6,
              sides: ['RIGHT LEAD', 'LEFT LEAD'],
              prepSec: 5,
              switchSec: 12,
              restSec: 45,
              phases: [
                { phase: 'LOWER SLOW (3s)', kind: 'lower', sec: 3, cue: 'Tuck tailbone first — drive knee straight over middle toes.' },
                { phase: 'BOTTOM PAUSE (1s)', kind: 'hold', sec: 1, cue: 'Hamstring covers calf — keep ribs down, zero low-back arch.' },
                { phase: 'DRIVE UP (1s)', kind: 'work', sec: 1, cue: 'Push straight through whole front foot.' }
              ]
            })
          }
        ],
        cues: [
          '90/90 IR Lift-Offs: Strengthens (not just stretches!) your right internal rotators — 10s push down, then 6×5s crisp heel lift-offs on Right (3 on Left).',
          'Closed-Chain IR: Teaches your right hip to hold internal rotation under bodyweight like walking/running.',
          'ATG Split Squat: 2×6/leg @ 3-1-1 tempo. Skip weighted backpack on Monday (Leg Day).'
        ],
        guardrail: 'Zero front-hip pinching — lean torso slightly away on 90/90 and never arch low back on split squats.'
      },
      {
        id: 'serratus_push',
        num: '03',
        daily: true,
        gymCore: true,
        timeLabel: '2–4.5 min',
        prop: 'Wall + Floor',
        title: 'Serratus Wall Slides → Push-Up Plus',
        corrects: 'Medial scapular winging, unstable scapula & APT core sag',
        builds: 'Serratus anterior control, shoulder armor & hollow core',
        subMoves: [
          {
            name: 'Serratus Wall Slides',
            vid: 'rel5a-IqhhE',
            plate: 'assets/rituals/wall_slides.svg',
            channel: 'Squat University',
            prescription: '2 sets × 8 reps',
            tempoLabel: '2s UP · 2s PRESS · 2s DOWN',
            restLabel: '30s rest',
            focus: 'Forearms pressed into wall, RIBS TUCKED DOWN, hold 2s peak protraction at top without shrugging.',
            steps: makeTempoSteps({
              sets: 2,
              reps: 8,
              prepSec: 5,
              restSec: 30,
              phases: [
                { phase: 'SLIDE UP (2s)', kind: 'work', sec: 2, cue: 'Press forearms into wall, wrap shoulder blades forward & up.' },
                { phase: 'PRESS & HOLD (2s)', kind: 'hold', sec: 2, cue: 'Ribs LOCKED DOWN — push into wall, zero upper-trap shrug.' },
                { phase: 'LOWER SLOW (2s)', kind: 'lower', sec: 2, cue: 'Keep wall tension all the way down.' }
              ]
            })
          },
          {
            name: 'Pseudo-Planche Push-Up Plus',
            vid: 'TZ63httkob4',
            plate: 'assets/rituals/planche_pushup.jpg',
            channel: 'FitnessFAQs',
            prescription: '2 sets × 8 reps (Off-Gym)',
            tempoLabel: '3s DOWN · 1s PAUSE · 2s PLUS',
            restLabel: '60s rest',
            focus: 'Fingers out 45°, hollow body, lean past wrists, hold a 2s maximal serratus push-away at top.',
            steps: makeTempoSteps({
              sets: 2,
              reps: 8,
              prepSec: 6,
              restSec: 60,
              phases: [
                { phase: 'LOWER SLOW (3s)', kind: 'lower', sec: 3, cue: 'Hollow body — keep shoulders leaned forward over hands.' },
                { phase: 'BOTTOM PAUSE (1s)', kind: 'work', sec: 1, cue: 'Stay tight — zero lumbar sag.' },
                { phase: 'PUSH + PROTRACT (2s)', kind: 'hold', sec: 2, cue: 'Lock elbows & push floor away hard to wrap scapulae flat!' }
              ]
            })
          }
        ],
        cues: [
          'Wall Slides (Gym & Off Days): 2×8 @ 2-2-2 tempo. Feel the muscle under your armpits (serratus) burn.',
          'Push-Up Plus (Off-Gym Days): 2×8 @ 3-1-2 with a strict 2s push-away lock at the top of every rep.',
          'On Sun/Mon/Tue (Gym Days): run Wall Slides only so your pressing stays 100% fresh.'
        ],
        guardrail: 'Keep ribs locked down — if low back sags or shoulder blades pinch together, reduce forward lean.'
      },
      armorBlock,
      {
        id: 'reset_9090',
        num: '05',
        daily: true,
        gymCore: true,
        timeLabel: '2.5 min',
        prop: 'Bed Edge or Wall',
        title: '90-90 Heel-Dig APT & Rib-Drop (4-8-3)',
        corrects: 'Anterior Pelvic Tilt, flared ribs, cortisol spike & jaw clenching',
        builds: 'Diaphragm control, oblique rib-lock & post-gym mental clarity',
        subMoves: [
          {
            name: 'PRI 90/90 Breathing (4-8-3)',
            vid: '3x2uhhcu-LA',
            plate: 'assets/rituals/pri_9090.jpg',
            channel: 'Neal Hallinan',
            prescription: '8 breaths (~2 min)',
            tempoLabel: '4s IN · 8s EXHALE · 3s PAUSE',
            restLabel: 'Continuous flow',
            focus: 'Heels pull gently down to turn hamstrings on & scoop tailbone 2 cm; drop lower ribs fully on every 8s exhale.',
            steps: makeTempoSteps({
              sets: 1,
              reps: 8,
              prepSec: 5,
              restSec: 0,
              phases: [
                { phase: 'NASAL INHALE (4s)', kind: 'work', sec: 4, cue: 'Soft quiet breath into your upper back — zero neck or shoulder lifting.' },
                { phase: 'EXHALE — DROP RIBS (8s)', kind: 'lower', sec: 8, cue: 'Full slow sigh until lower ribs drop & side abs lock in; mild hamstring pull.' },
                { phase: 'EMPTY PAUSE (3s)', kind: 'hold', sec: 3, cue: 'Hold rib position calmly — lips closed, teeth apart, tongue soft on palate.' }
              ]
            })
          },
          {
            name: 'Spiral Open-Book',
            vid: 'peeW19ofFUg',
            plate: 'assets/rituals/open_book.jpg',
            channel: 'Elite Performance Institute',
            prescription: '5 breaths / side',
            tempoLabel: '4s IN · 6s OPEN EXHALE',
            restLabel: '10s switch',
            focus: 'Top knee pinned down; glide thoracic spine open on every 6s exhale to unwind spiral fascia & jaw.',
            steps: makeTempoSteps({
              sets: 1,
              reps: 5,
              sides: ['OPEN RIGHT', 'OPEN LEFT'],
              prepSec: 5,
              switchSec: 10,
              restSec: 0,
              phases: [
                { phase: 'INHALE AT CENTER (4s)', kind: 'work', sec: 4, cue: 'Pin top knee firmly to floor/pillow.' },
                { phase: 'EXHALE — ROTATE OPEN (6s)', kind: 'lower', sec: 6, cue: 'Follow top hand with eyes — let upper back melt toward floor, soft jaw.' }
              ]
            })
          }
        ],
        cues: [
          'Heels on bed edge/wall (knees & hips 90°). Gently pull heels down to fire hamstrings & scoop tailbone 2 cm (don’t squeeze glutes).',
          'Exhale 8s fully until lower ribs drop → pause 3s empty → soft 4s nasal inhale into upper back.',
          'Lips closed, teeth slightly apart, tongue light on palate.'
        ],
        guardrail: 'Keep throat, neck, and jaw 100% soft — zero shoulder shrugging on inhale.'
      },
      {
        id: 'shadow_engine',
        num: '06',
        daily: false,
        gymCore: false,
        timeLabel: '11 min (2×/Wk)',
        prop: '2×2m Floor Space',
        title: '2×/Wk Engine: Switch-Stance Shadowboxing',
        corrects: 'Spiral fascial stiffness, one-sided hip twist & running air-hunger',
        builds: 'VO₂ max engine, rapid agility, fighting reflexes & work capacity',
        subMoves: [
          {
            name: '3×3m Switch-Stance Rounds',
            vid: 'J4j3AOVWuHE',
            plate: 'assets/rituals/shadowboxing.jpg',
            channel: 'Tony Jeffries',
            prescription: '3 rounds × 3:00',
            tempoLabel: '3:00 WORK / 1:00 NASAL REST',
            restLabel: '60s nasal rest',
            focus: 'R1 Orthodox · R2 Southpaw · R3 Switch freely — light balls-of-feet bounce, loose shoulders.',
            steps: [
              { phase: 'GET READY', kind: 'prep', sec: 5, meta: 'ROUND 1 / 3', cue: 'Hands up, chin tucked, loose shoulders, light on balls of feet.' },
              { phase: 'ROUND 1 — ORTHODOX', kind: 'work', sec: 180, meta: 'ROUND 1 / 3 • 3:00', cue: 'Jab-cross-hook, head slips & pivots — keep feet light and jaw relaxed.' },
              { phase: 'NASAL REST', kind: 'rest', sec: 60, meta: 'AFTER ROUND 1', cue: 'Hands off knees — slow nasal inhales, long exhales to drop heart rate fast.' },
              { phase: 'ROUND 2 — SOUTHPAW', kind: 'work', sec: 180, meta: 'ROUND 2 / 3 • 3:00', cue: 'Switch stance to Southpaw — trains symmetrical hip & spiral fascia rotation!' },
              { phase: 'NASAL REST', kind: 'rest', sec: 60, meta: 'AFTER ROUND 2', cue: 'Strict nasal recovery breathing — prepare for final round.' },
              { phase: 'ROUND 3 — SWITCH FLOW', kind: 'work', sec: 180, meta: 'ROUND 3 / 3 • 3:00', cue: 'Switch stances freely, fast crisp combinations + footwork pivots to the bell!' }
            ]
          }
        ],
        cues: [
          'Run twice a week on off-gym days (Wed–Sat) + add 1×/wk 20–30 min easy Zone 2 walk/jog for deep aerobic base.',
          'Bounce light on balls of feet, chin tucked, jaw loose; flow combos + slips + pivots.',
          'Strict nasal breathing during every 60s rest to train fast heart-rate recovery.'
        ],
        guardrail: 'Stay loose — hunched tense shoulders drain stamina fast and tighten neck/jaw.'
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

  function getActiveSubMove() {
    const blocks = getBodyBlocks();
    const block = blocks[ritualsState.activeBlockIdx] || blocks[0];
    const sub = block.subMoves[ritualsState.activeSubIdx] || block.subMoves[0];
    return { block, sub, steps: Array.isArray(sub?.steps) && sub.steps.length ? sub.steps : [{ phase: 'WORK', kind: 'work', sec: 60, meta: 'SET 1/1', cue: sub?.focus || '' }] };
  }

  function chimeForPhaseKind(kind) {
    if (kind === 'work') playChime(740, 0.11);
    else if (kind === 'hold') playChime(620, 0.11);
    else if (kind === 'lower') playChime(440, 0.11);
    else if (kind === 'rest') playChime(360, 0.1);
    else playChime(520, 0.08);
  }

  function initPacerForActiveMove() {
    const { steps } = getActiveSubMove();
    ritualsState.pacerStepIdx = 0;
    ritualsState.pacerStepRem = steps[0]?.sec || 30;
    ritualsState.pacerCompleted = false;
    ritualsState.pacerLastCountdownSec = -1;
  }

  function computePacerSnapshot() {
    const { steps } = getActiveSubMove();
    const totalSec = steps.reduce((acc, s) => acc + Number(s.sec || 0), 0);
    const idx = Math.max(0, Math.min(steps.length - 1, ritualsState.pacerStepIdx));
    const step = steps[idx] || steps[0];
    const stepDur = Math.max(1, Number(step.sec || 1));
    const rem = ritualsState.pacerCompleted ? 0 : Math.max(0, ritualsState.pacerStepRem || (ritualsState.timerRunning ? 0 : stepDur));
    const elapsedBefore = steps.slice(0, idx).reduce((acc, s) => acc + Number(s.sec || 0), 0);
    const elapsedTotal = ritualsState.pacerCompleted ? totalSec : (elapsedBefore + (stepDur - rem));
    const totalRem = Math.max(0, totalSec - elapsedTotal);
    const stepPct = ritualsState.pacerCompleted ? 100 : Math.max(0, Math.min(100, ((stepDur - rem) / stepDur) * 100));
    const overallPct = totalSec > 0 ? Math.max(0, Math.min(100, (elapsedTotal / totalSec) * 100)) : 0;
    const nextStep = !ritualsState.pacerCompleted && idx + 1 < steps.length ? steps[idx + 1] : null;
    return { steps, idx, step, rem, totalSec, totalRem, stepPct, overallPct, nextStep };
  }

  function updateTimerDom() {
    const heroEl = document.getElementById('ritual-hero-pacer');
    const clockEl = document.getElementById('ritual-timer-clock');
    const phaseEl = document.getElementById('ritual-pacer-phase');
    const metaEl = document.getElementById('ritual-pacer-meta');
    const cueEl = document.getElementById('ritual-pacer-cue');
    const nextEl = document.getElementById('ritual-pacer-next');
    const stepCountEl = document.getElementById('ritual-pacer-stepcount');
    const totalRemEl = document.getElementById('ritual-pacer-totalrem');
    const stepBarEl = document.getElementById('ritual-pacer-stepbar');
    const overallBarEl = document.getElementById('ritual-pacer-overallbar');
    const btnEl = document.getElementById('ritual-timer-start');
    if (!clockEl) return;

    const snap = computePacerSnapshot();
    const kind = ritualsState.pacerCompleted ? 'done' : (snap.step.kind || 'work');

    if (heroEl) {
      heroEl.dataset.phaseKind = kind;
      heroEl.classList.toggle('is-running', ritualsState.timerRunning);
    }
    clockEl.textContent = ritualsState.pacerCompleted ? 'DONE' : fmtClock(snap.rem);
    if (phaseEl) phaseEl.textContent = ritualsState.pacerCompleted ? 'MOVE COMPLETE — NICE WORK' : snap.step.phase;
    if (metaEl) metaEl.textContent = ritualsState.pacerCompleted ? `${snap.steps.length} / ${snap.steps.length} PHASES COMPLETE` : snap.step.meta;
    if (cueEl) cueEl.textContent = ritualsState.pacerCompleted ? 'Switch to the next sub-move above or mark this block done.' : snap.step.cue;
    if (nextEl) {
      nextEl.textContent = snap.nextStep
        ? `Next: ${snap.nextStep.phase} (${snap.nextStep.sec}s)`
        : (ritualsState.pacerCompleted ? 'Ready to advance' : 'Final phase of this drill');
    }
    if (stepCountEl) stepCountEl.textContent = `STEP ${snap.idx + 1} / ${snap.steps.length}`;
    if (totalRemEl) totalRemEl.textContent = `${fmtClock(snap.totalRem)} left`;
    if (stepBarEl) stepBarEl.style.width = `${snap.stepPct.toFixed(1)}%`;
    if (overallBarEl) overallBarEl.style.width = `${snap.overallPct.toFixed(1)}%`;
    if (btnEl) {
      btnEl.textContent = ritualsState.timerRunning ? '❚❚ PAUSE' : (ritualsState.pacerCompleted ? '↺ RUN AGAIN' : '▶ START');
    }
  }

  function toggleTimer() {
    const { steps } = getActiveSubMove();
    if (ritualsState.pacerCompleted) {
      initPacerForActiveMove();
    }
    if (ritualsState.pacerStepRem <= 0) {
      ritualsState.pacerStepRem = steps[ritualsState.pacerStepIdx]?.sec || 30;
    }

    if (ritualsState.timerRunning) {
      stopTimer();
      updateTimerDom();
      return;
    }

    ritualsState.timerRunning = true;
    chimeForPhaseKind(steps[ritualsState.pacerStepIdx]?.kind || 'work');
    ritualsState.timerInterval = setInterval(() => {
      const activeData = getActiveSubMove();
      const curStep = activeData.steps[ritualsState.pacerStepIdx];
      if (!curStep) {
        stopTimer();
        return;
      }
      ritualsState.pacerStepRem -= 0.1;

      // Gentle 3-2-1 audio pips on longer work/rest blocks (>= 10s)
      const ceilRem = Math.ceil(ritualsState.pacerStepRem);
      if (curStep.sec >= 10 && ceilRem >= 1 && ceilRem <= 3 && ceilRem !== ritualsState.pacerLastCountdownSec) {
        ritualsState.pacerLastCountdownSec = ceilRem;
        playChime(500, 0.045);
      }

      if (ritualsState.pacerStepRem <= 0.01) {
        ritualsState.pacerLastCountdownSec = -1;
        if (ritualsState.pacerStepIdx + 1 < activeData.steps.length) {
          ritualsState.pacerStepIdx += 1;
          const next = activeData.steps[ritualsState.pacerStepIdx];
          ritualsState.pacerStepRem = next.sec;
          chimeForPhaseKind(next.kind);
        } else {
          ritualsState.pacerStepRem = 0;
          ritualsState.pacerCompleted = true;
          stopTimer();
          playChime(660, 0.14);
          setTimeout(() => playChime(880, 0.28), 140);
        }
      }
      updateTimerDom();
    }, 100);
    updateTimerDom();
  }

  function stepPacer(delta) {
    const { steps } = getActiveSubMove();
    const nextIdx = Math.max(0, Math.min(steps.length - 1, ritualsState.pacerStepIdx + (delta > 0 ? 1 : -1)));
    ritualsState.pacerStepIdx = nextIdx;
    ritualsState.pacerStepRem = steps[nextIdx].sec;
    ritualsState.pacerCompleted = false;
    ritualsState.pacerLastCountdownSec = -1;
    if (ritualsState.timerRunning) chimeForPhaseKind(steps[nextIdx].kind);
    updateTimerDom();
  }

  function resetTimer() {
    stopTimer();
    initPacerForActiveMove();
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
    stopTimer();
    initPacerForActiveMove();
    queueSaveRituals();
    renderRitualsView();
  }

  function selectBodyBlock(idx, subIdx = 0) {
    const blocks = getBodyBlocks();
    ritualsState.activeBlockIdx = Math.max(0, Math.min(blocks.length - 1, Number(idx) || 0));
    ritualsState.activeSubIdx = Number(subIdx) || 0;
    stopTimer();
    initPacerForActiveMove();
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

  // ---- Render Hero Dedication Pacer (Zero YouTube Thumbnails, 100% Offline, Exact Phases) ----
  function renderHeroPacerHTML(active, sub, isBlockDone) {
    const snap = computePacerSnapshot();
    const startSec = Number(sub.startSec || 0);
    const watchUrl = sub.vid
      ? `https://www.youtube.com/watch?v=${encodeURIComponent(sub.vid)}${startSec > 0 ? `&t=${startSec}s` : ''}`
      : '';
    const bonusStartSec = Number(sub.bonusStartSec || 0);
    const bonusUrl = sub.bonusVid
      ? `https://www.youtube.com/watch?v=${encodeURIComponent(sub.bonusVid)}${bonusStartSec > 0 ? `&t=${bonusStartSec}s` : ''}`
      : '';
    const kind = ritualsState.pacerCompleted ? 'done' : (snap.step.kind || 'work');

    return `
      <div id="ritual-hero-pacer" class="ritual-hero-pacer ${ritualsState.timerRunning ? 'is-running' : ''}" data-phase-kind="${kind}">
        <!-- Top Telemetry Bar -->
        <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 8px; width: 100%;">
          <span id="ritual-pacer-meta" class="ritual-pacer-meta font-mono">${escapeRitualHtml(ritualsState.pacerCompleted ? `${snap.steps.length} / ${snap.steps.length} PHASES COMPLETE` : snap.step.meta)}</span>
          <div class="row" style="gap: 10px; align-items: center;">
            <span id="ritual-pacer-stepcount" class="font-mono text-muted" style="font-size: 0.7rem;">STEP ${snap.idx + 1} / ${snap.steps.length}</span>
            <span id="ritual-pacer-totalrem" class="font-mono" style="font-size: 0.72rem; color: var(--hud-violet);">${fmtClock(snap.totalRem)} left</span>
          </div>
        </div>

        <!-- Center Monumental Phase & Clock -->
        <div class="ritual-hero-center">
          <div id="ritual-pacer-phase" class="ritual-hero-phase font-mono">${escapeRitualHtml(ritualsState.pacerCompleted ? 'MOVE COMPLETE — NICE WORK' : snap.step.phase)}</div>
          <div id="ritual-timer-clock" class="ritual-hero-clock font-mono">${ritualsState.pacerCompleted ? 'DONE' : fmtClock(snap.rem)}</div>
          <div id="ritual-pacer-cue" class="ritual-hero-cue">${escapeRitualHtml(ritualsState.pacerCompleted ? 'Switch to the next sub-move above or mark this block done.' : snap.step.cue)}</div>
          <div id="ritual-pacer-next" class="ritual-hero-next font-mono">${escapeRitualHtml(snap.nextStep ? `Next: ${snap.nextStep.phase} (${snap.nextStep.sec}s)` : (ritualsState.pacerCompleted ? 'Ready to advance' : 'Final phase of this drill'))}</div>
        </div>

        <!-- Dual Progress Bars (Active Phase + Total Drill) -->
        <div class="stack" style="gap: 6px; width: 100%;">
          <div class="ritual-hero-track">
            <div id="ritual-pacer-stepbar" class="ritual-hero-fill" style="width: ${snap.stepPct.toFixed(1)}%;"></div>
          </div>
          <div class="ritual-hero-overall-track">
            <div id="ritual-pacer-overallbar" class="ritual-hero-overall-fill" style="width: ${snap.overallPct.toFixed(1)}%;"></div>
          </div>
        </div>

        <!-- Prominent Tactile Transport Controls -->
        <div class="ritual-hero-controls">
          <div class="row flex-wrap" style="gap: 8px; align-items: center;">
            <button id="ritual-timer-start" type="button" class="tactical-btn tactical-btn-primary ritual-hero-play" onclick="window.axisRituals.toggleTimer()">${ritualsState.timerRunning ? '❚❚ PAUSE' : (ritualsState.pacerCompleted ? '↺ RUN AGAIN' : '▶ START')}</button>
            <button type="button" class="tactical-btn tactical-btn-sm" onclick="window.axisRituals.stepPacer(-1)" title="Previous phase">⏮</button>
            <button type="button" class="tactical-btn tactical-btn-sm" onclick="window.axisRituals.stepPacer(1)" title="Next phase">⏭ Next</button>
            <button type="button" class="tactical-btn tactical-btn-sm" onclick="window.axisRituals.resetTimer()">↺ Reset</button>
          </div>
          <div class="row flex-wrap" style="gap: 6px; align-items: center;">
            ${bonusUrl ? `<a href="${bonusUrl}" target="_blank" rel="noopener noreferrer" class="tactical-btn tactical-btn-sm">${escapeRitualHtml(sub.bonusLabel || 'Ref ↗')}</a>` : ''}
            ${watchUrl ? `<a href="${watchUrl}" target="_blank" rel="noopener noreferrer" class="tactical-btn tactical-btn-sm" title="Optional short form reference">Form Ref ↗</a>` : ''}
            <button type="button" class="tactical-btn tactical-btn-sm ${isBlockDone ? 'active' : ''}" onclick="window.axisRituals.toggleDone('${active.id}')">${isBlockDone ? '✓ Block Done' : 'Mark Done'}</button>
          </div>
        </div>
      </div>

      <!-- Exact Contraction / Hold / Rest Spec Strip -->
      <div class="ritual-spec-strip">
        <div class="ritual-spec-cell">
          <span class="ritual-spec-k">PRESCRIPTION</span>
          <span class="ritual-spec-v">${escapeRitualHtml(sub.prescription || active.timeLabel)}</span>
        </div>
        <div class="ritual-spec-cell">
          <span class="ritual-spec-k">CONTRACTION / TEMPO</span>
          <span class="ritual-spec-v" style="color: var(--hud-violet);">${escapeRitualHtml(sub.tempoLabel || 'Controlled')}</span>
        </div>
        <div class="ritual-spec-cell">
          <span class="ritual-spec-k">REST</span>
          <span class="ritual-spec-v">${escapeRitualHtml(sub.restLabel || 'As needed')}</span>
        </div>
      </div>

      ${sub.plate ? `
        <div class="ritual-plate-card" onclick="window.axisRituals.openPlateLightbox('${escapeRitualHtml(sub.plate)}', '${escapeRitualHtml(sub.name)}', '${escapeRitualHtml(sub.focus || '')}')" role="button" tabindex="0" title="Tap to inspect form plate fullscreen">
          <div class="ritual-plate-head">
            <span class="ritual-plate-tag">START</span>
            <span class="font-mono text-muted" style="font-size: 0.64rem; letter-spacing: 0.1em;">FORM PLATE • TAP TO EXPAND ⤢</span>
            <span class="ritual-plate-tag is-peak">PEAK</span>
          </div>
          <img src="${escapeRitualHtml(sub.plate)}" alt="${escapeRitualHtml(sub.name)} biomechanics" class="ritual-plate-img" loading="eager" />
        </div>
      ` : ''}
    `;
  }

  function openPlateLightbox(src, title, caption) {
    closePlateLightbox();
    const portal = document.createElement('div');
    portal.id = 'ritual-plate-lightbox';
    portal.className = 'ritual-plate-lightbox';
    portal.onclick = (e) => { if (e.target === portal) closePlateLightbox(); };
    portal.innerHTML = `
      <div class="ritual-plate-modal">
        <div class="row" style="justify-content: space-between; align-items: center; gap: 10px;">
          <span class="font-mono" style="font-size: 0.78rem; color: var(--hud-violet); letter-spacing: 0.1em;">${escapeRitualHtml(title || 'FORM PLATE').toUpperCase()}</span>
          <button type="button" class="tactical-btn tactical-btn-sm" onclick="window.axisRituals.closePlateLightbox()">Close</button>
        </div>
        <div class="ritual-plate-modal-frame">
          <img src="${escapeRitualHtml(src)}" alt="${escapeRitualHtml(title || 'Form plate')}" />
        </div>
        ${caption ? `<div class="text-sm text-muted" style="line-height: 1.5;">${escapeRitualHtml(caption)}</div>` : ''}
      </div>
    `;
    document.body.appendChild(portal);
  }

  function closePlateLightbox() {
    document.getElementById('ritual-plate-lightbox')?.remove();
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

          <!-- RIGHT: Hero Dedication Pacer + Exact Contraction Specs + Compact Cues -->
          <div class="cockpit-card-flat stack" style="padding: 18px; gap: 14px;">
            <div class="row flex-wrap" style="justify-content: space-between; align-items: flex-start; gap: 10px;">
              <div class="stack" style="gap: 3px; min-width: 0;">
                <span class="font-mono text-sm" style="color: var(--hud-violet);">${active.num} / 06 • ${active.timeLabel} • ${escapeRitualHtml(active.prop)}</span>
                <div class="text-main" style="font-weight: 700; font-size: 1.04rem;">${escapeRitualHtml(active.title)}</div>
              </div>
              ${active.subMoves.length > 1 ? `
                <div class="row flex-wrap" style="gap: 6px;">
                  ${active.subMoves.map((m, idx) => `
                    <button type="button" class="tactical-btn tactical-btn-sm ${idx === ritualsState.activeSubIdx ? 'active' : ''}" onclick="window.axisRituals.selectBlock(${ritualsState.activeBlockIdx}, ${idx})">${escapeRitualHtml(m.name)}</button>
                  `).join('')}
                </div>
              ` : ''}
            </div>

            ${renderHeroPacerHTML(active, sub, doneSet.has(active.id))}

            <div class="grid grid-cols-1 md-grid-cols-2" style="gap: 10px;">
              <div class="ritual-meta-box">
                <span class="axis-section-overline">Execution Cues</span>
                <ul class="ritual-cue-list">
                  ${active.cues.map(c => `<li>${escapeRitualHtml(c)}</li>`).join('')}
                </ul>
              </div>
              <div class="ritual-meta-box stack" style="gap: 10px; justify-content: space-between;">
                <div>
                  <span class="axis-section-overline" style="color: var(--hud-violet);">Corrects → Builds</span>
                  <div class="text-sm text-main" style="margin-top: 4px; line-height: 1.45;">${escapeRitualHtml(active.corrects)} → <strong style="color: var(--hud-optimal);">${escapeRitualHtml(active.builds)}</strong></div>
                </div>
                <div>
                  <span class="axis-section-overline" style="color: var(--hud-critical);">Guardrail</span>
                  <div class="text-sm text-muted" style="margin-top: 4px; line-height: 1.45;">${escapeRitualHtml(active.guardrail)}</div>
                </div>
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
          <div class="ritual-plate-card" onclick="window.axisRituals.openPlateLightbox('assets/rituals/neck_4way.svg', '4-Way Gravity Neck Positions', 'Supine Flexion · Prone Extension · Side-Lying Left & Right cleanly off bed edge.')" role="button" tabindex="0">
            <div class="ritual-plate-head">
              <span class="ritual-plate-tag">FLEX / EXT</span>
              <span class="font-mono text-muted" style="font-size: 0.64rem; letter-spacing: 0.1em;">4-WAY GRAVITY POSITIONS • TAP TO EXPAND ⤢</span>
              <span class="ritual-plate-tag is-peak">SIDE L / R</span>
            </div>
            <img src="assets/rituals/neck_4way.svg" alt="4-Way Gravity Neck Positions" class="ritual-plate-img" />
          </div>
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
    initPacerForActiveMove();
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
    stepPacer,
    resetTimer,
    openPlateLightbox,
    closePlateLightbox,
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
