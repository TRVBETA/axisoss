/* ------------------------------------------
   AXIS OS // music-deck.js
   Curated high-ROI Music Theory, Modes, Harmony,
   Rhythm, Genre & Ear-ID Deck + Groove Presets +
   Real-Life Track Reference Banks.
   ------------------------------------------ */

(function () {
  'use strict';

  const CATEGORIES = [
    { id: 'all', label: 'ALL', desc: 'Ordered path: grammar → modes → harmony → rhythm → genres → ear' },
    { id: 'grammar', label: 'GRAMMAR', desc: 'Semitones, intervals, scales, keys, relative vs parallel' },
    { id: 'modes', label: 'MODES', desc: 'LIMDAPL, Method #1 & #2, W/H rotations, producer palettes' },
    { id: 'harmony', label: 'HARMONY', desc: 'Triads, 7ths/9ths, diatonic functions, borrowed chords, voice leading' },
    { id: 'rhythm', label: 'RHYTHM', desc: 'Subdivisions, swing, half-time, 3-3-2, polyrhythms, pocket' },
    { id: 'genres', label: 'GENRES', desc: 'BPM, drum grids, and harmonic signatures by genre' },
    { id: 'ear_keys', label: 'EAR & KEYS', desc: 'Finding key by ear, audio intervals, chords, modes, progressions' }
  ];

  // Producer palettes with exact theory specs & playable audio
  const PALETTES = [
    {
      id: 'pigeon_dark',
      name: 'PIGEON DARK',
      keyLabel: 'F# Dorian',
      bpm: '70–80 BPM (or 140–160 half-time)',
      ref: 'MOND / Muhab / Daft Punk "Get Lucky" (same i–IV Dorian engine, darker tempo)',
      formula: '1  2  b3  4  5  6  b7',
      notes: 'F#  G#  A  B  C#  D#  E',
      signature: 'Natural 6 (D#) over a minor tonic (F#m)',
      parentMajor: 'E Major (F# is degree 2)',
      coreChords: 'F#m7 (i)  •  B7 / B9 (IV)  •  Emaj7 (bVII)  •  C#m7 (v)',
      rootMidi: 54,
      scaleSemis: [0, 2, 3, 5, 7, 9, 10, 12],
      vampChords: [
        [54, 57, 61, 64], // F#m7
        [59, 63, 66, 69]  // B7
      ]
    },
    {
      id: 'opium_float',
      name: 'OPIUM FLOAT',
      keyLabel: 'E Phrygian',
      bpm: '65–75 BPM (or 130–150 half-time)',
      ref: 'Sofaygo / Lucki / Playboi Carti / Travis Scott "Goosebumps" (b2 tension)',
      formula: '1  b2  b3  4  5  b6  b7',
      notes: 'E  F  G  A  B  C  D',
      signature: 'Flat 2 (F) — 1 semitone above the root (E)',
      parentMajor: 'C Major (E is degree 3)',
      coreChords: 'Em7 (i)  •  Fmaj7 (bII)  •  Dm7 (bvii)  •  Am7 (iv)',
      rootMidi: 52,
      scaleSemis: [0, 1, 3, 5, 7, 8, 10, 12],
      vampChords: [
        [52, 55, 59, 62], // Em7
        [53, 57, 60, 64]  // Fmaj7
      ]
    },
    {
      id: 'parker_room',
      name: 'PARKER ROOM',
      keyLabel: 'A Lydian',
      bpm: '80–90 BPM',
      ref: 'Tame Impala "Apocalypse Dreams" / Frank Ocean "Pink + White" vibe',
      formula: '1  2  3  #4  5  6  7',
      notes: 'A  B  C#  D#  E  F#  G#',
      signature: 'Sharp 4 (D#) — lifts a major key without resolving down',
      parentMajor: 'E Major (A is degree 4)',
      coreChords: 'Amaj7 (I)  •  B7 / B (II)  •  G#m7 (vii)  •  F#m9 (vi)',
      rootMidi: 57,
      scaleSemis: [0, 2, 4, 6, 7, 9, 11, 12],
      vampChords: [
        [57, 61, 64, 68], // Amaj7
        [59, 63, 66, 71]  // B major
      ]
    }
  ];

  // Interactive rhythm/groove presets (16-step grid; 2 = ghost/soft velocity)
  const GROOVES = [
    {
      id: 'trap_halftime',
      kit: 'trap',
      name: 'Dark Trap / Opium (Half-time)',
      bpm: 140,
      swing: 0,
      tag: '130–155 BPM • Snare on 3',
      examples: 'Playboi Carti "Sky", Travis Scott "Highest in the Room", Lucki "New Drank"',
      explain: 'Feels like 70 BPM. Snare hits once per bar on beat 3 (step 9). 808/kick leaves wide empty space for vocals & pads.',
      kick:  [1,0,0,0, 0,0,0,1, 0,0,1,0, 0,0,0,0],
      snare: [0,0,0,0, 0,0,0,0, 1,0,0,0, 0,0,0,0],
      hat:   [1,0,1,0, 1,0,1,1, 1,0,1,0, 1,1,1,0]
    },
    {
      id: 'boombap_swing',
      kit: 'boom',
      name: 'Boom-Bap / Lo-Fi Pocket',
      bpm: 88,
      swing: 0.22,
      tag: '80–96 BPM • Swung 16ths • Snare on 2 & 4',
      examples: 'J Dilla "Don’t Cry", Mobb Deep "Shook Ones Pt. II", Joey Bada$$ "95 Til Infinity"',
      explain: 'Classic head-nod. Snare on beats 2 & 4 (steps 5 & 13) with ghost snare hits (soft) and ~60% MPC swing.',
      kick:  [1,0,0,0, 0,0,0,1, 0,0,1,0, 0,0,2,0],
      snare: [0,0,0,0, 1,0,0,2, 0,0,0,0, 1,0,0,2],
      hat:   [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,0]
    },
    {
      id: 'drill_332',
      kit: 'trap',
      name: 'UK Drill / Tresillo Bounce (3-3-2)',
      bpm: 142,
      swing: 0,
      tag: '138–146 BPM • 3-3-2 hats • Delayed snare',
      examples: 'Pop Smoke "Dior", Central Cee "Doja", Headie One "Only You Freestyle"',
      explain: 'Hats accent the 3-3-2 Tresillo (steps 1, 4, 7). Snare hits on 3 in bar 1, then shifts late onto beat 4 in bar 2.',
      kick:  [1,0,0,0, 0,0,0,0, 0,0,1,0, 0,0,1,0],
      snare: [0,0,0,0, 0,0,0,0, 1,0,0,0, 0,0,0,0],
      hat:   [1,0,0,1, 0,0,1,0, 1,0,0,1, 0,0,1,0]
    },
    {
      id: 'psych_groove',
      kit: 'boom',
      name: 'Psych / Tame Impala (Linear)',
      bpm: 96,
      swing: 0.08,
      tag: '85–115 BPM • Dry punchy snare • Driving 8ths',
      examples: 'Tame Impala "The Less I Know The Better", "Let It Happen", "Borderline"',
      explain: 'Punchy dry snare on 2 & 4 with syncopated kick pickups before beat 3 and ghosted 16th snare fills.',
      kick:  [1,0,0,0, 0,0,1,0, 0,1,0,0, 0,0,1,0],
      snare: [0,0,0,0, 1,0,0,2, 0,0,0,0, 1,0,0,0],
      hat:   [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,1]
    },
    {
      id: 'house_four',
      kit: 'trap',
      name: 'House / 4-on-the-Floor',
      bpm: 124,
      swing: 0.12,
      tag: '120–128 BPM • Kick 1-2-3-4 • Off-beat hat',
      examples: 'Kaytranada "10%", Daft Punk "Around the World", Drake "Massive"',
      explain: 'Kick on every quarter note (1, 5, 9, 13). Open hat on every "&" (3, 7, 11, 15). Clap on 2 & 4.',
      kick:  [1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0],
      snare: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0],
      hat:   [0,0,1,0, 0,0,1,0, 0,0,1,0, 0,0,1,0]
    },
    {
      id: 'afro_tresillo',
      kit: 'afro',
      name: 'Afrobeats / Dancehall (3-3-2)',
      bpm: 104,
      swing: 0.1,
      tag: '98–112 BPM • Rimshot Tresillo',
      examples: 'Burna Boy "Last Last", Wizkid "Essence", Drake "One Dance"',
      explain: 'The 3-3-2 skeleton (steps 1, 4, 7) on rim/snare against a steady kick. Backbone of Afro, Reggaeton, and modern pop.',
      kick:  [1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0],
      snare: [0,0,0,1, 0,0,1,0, 0,0,0,1, 0,0,1,0],
      hat:   [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,0]
    }
  ];

  // Structured Ear Dojo Banks with REAL musical context & real-life track references
  const DOJO_BANKS = {
    // 1) Functional In-Key Scale Degrees (Cadence first -> single degree)
    degrees: [
      { id: 'deg_1', label: '1 (Tonic / Home)', semis: 0, tip: 'Total rest — zero pull anywhere.', realLife: 'Where every chorus resolves.' },
      { id: 'deg_b2', label: 'b2 (Phrygian)', semis: 1, tip: '1 semitone above home — pulls sharply DOWN to 1.', realLife: 'Travis Scott "Goosebumps" bass, dark trap & Hijaz hooks.' },
      { id: 'deg_2', label: '2 (Major 2nd)', semis: 2, tip: 'Open step above home — wants to fall to 1 or climb to 3.', realLife: 'Start of almost every pop/R&B melody.' },
      { id: 'deg_b3', label: 'b3 (Minor 3rd)', semis: 3, tip: 'Instant minor color — dark, serious anchor.', realLife: 'Every minor trap / hip-hop lead.' },
      { id: 'deg_3', label: '3 (Major 3rd)', semis: 4, tip: 'Warm, bright major anchor.', realLife: 'Frank Ocean "Pink + White", Tame Impala major hooks.' },
      { id: 'deg_4', label: '4 (Perfect 4th)', semis: 5, tip: 'Suspended lift — pulls gently down to 3.', realLife: 'Classic R&B sus4 tension.' },
      { id: 'deg_s4', label: '#4 (Lydian / Tritone)', semis: 6, tip: 'Floating, sharp pull UP to 5.', realLife: 'Tame Impala "Apocalypse Dreams", Simpsons theme.' },
      { id: 'deg_5', label: '5 (Perfect 5th)', semis: 7, tip: 'Second most stable note after home — wide open.', realLife: 'Power chords & bass fifth leaps.' },
      { id: 'deg_b6', label: 'b6 (Minor 6th)', semis: 8, tip: 'Dark cinematic ache — pulls strongly DOWN 1 semitone to 5.', realLife: 'Metro Boomin dark minor loops, Kanye "Runaway" tension.' },
      { id: 'deg_6', label: '6 (Major 6th / Dorian)', semis: 9, tip: 'Soulful lift above 5 — signature note of Dorian when over minor.', realLife: 'Daft Punk "Get Lucky", MOND / Pigeon Dark vibe.' },
      { id: 'deg_b7', label: 'b7 (Flat 7th)', semis: 10, tip: 'Cool, relaxed approach to octave — blues/hip-hop/Mixolydian.', realLife: 'Almost every minor 7th hip-hop/R&B vocal riff.' },
      { id: 'deg_7', label: '7 (Leading Tone)', semis: 11, tip: 'Razor-sharp 1-semitone pull UP into the octave (1).', realLife: 'Harmonic minor V7 → i resolution, maj7 shimmer.' }
    ],

    // 2) Real 4-Chord Progressions (played with bass + warm Rhodes)
    progressions: [
      {
        id: 'prog_trap_min',
        label: 'i → bVI → bVII → i',
        chords: [[0,3,7,10], [-4,0,3,7], [-2,2,5,9], [0,3,7,10]],
        tip: 'Minor home → big drop to Major bVI → step up to Major bVII → home.',
        realLife: 'The Weeknd "Blinding Lights" / "Starboy" feel, Travis Scott, countless dark trap anthems.'
      },
      {
        id: 'prog_phrygian',
        label: 'i → bII → i (Phrygian)',
        chords: [[0,3,7,10], [1,5,8,12], [0,3,7,10], [1,5,8,12]],
        tip: 'Bass moves UP just 1 semitone (i → bII) and drops right back.',
        realLife: 'Playboi Carti / Opium dark loops, Travis Scott "Goosebumps", Egyptian Phrygian trap.'
      },
      {
        id: 'prog_dorian',
        label: 'i → IV → i (Dorian)',
        chords: [[0,3,7,10], [5,9,12,15], [0,3,7,10], [5,9,12,15]],
        tip: 'Minor tonic moving to a BRIGHT Major IV chord (natural 6 color).',
        realLife: 'Daft Punk "Get Lucky", Pink Floyd "Breathe", MOND / F# Dorian grooves.'
      },
      {
        id: 'prog_lydian',
        label: 'I → II → I (Lydian)',
        chords: [[0,4,7,11], [2,6,9,13], [0,4,7,11], [2,6,9,13]],
        tip: 'Major 7th tonic stepping UP a whole step to another Major chord (#4).',
        realLife: 'Tame Impala "Apocalypse Dreams" / psych dream-pop, Frank Ocean floaty transitions.'
      },
      {
        id: 'prog_andalusian',
        label: 'i → bVII → bVI → V',
        chords: [[0,3,7], [-2,2,5], [-4,0,3], [-5,-1,2]],
        tip: 'Bass walks straight DOWN: 1 → b7 → b6 → 5 (ending on Major V tension).',
        realLife: 'Hit the Road Jack, Arabic/Flamenco hooks, UK Drill & dramatic hip-hop samples.'
      },
      {
        id: 'prog_borrowed_iv',
        label: 'I → IV → iv → I (Borrowed iv)',
        chords: [[0,4,7], [5,9,12], [5,8,12], [0,4,7]],
        tip: 'Major IV suddenly turns MINOR (iv) before resolving home — b6 → 5 melt.',
        realLife: 'Radiohead "Creep", Frank Ocean, Tame Impala nostalgic drops, Kanye "Only One".'
      },
      {
        id: 'prog_pop_axis',
        label: 'I → V → vi → IV',
        chords: [[0,4,7], [7,11,14], [9,12,16], [5,9,12]],
        tip: 'The #1 pop progression of all time. Bright start, emotional dip on vi, lift on IV.',
        realLife: 'Let It Be, With or Without You, hundreds of pop & melodic rap choruses.'
      },
      {
        id: 'prog_minor_basic',
        label: 'i → iv → v → i (Natural Minor)',
        chords: [[0,3,7], [5,8,12], [7,10,14], [0,3,7]],
        tip: 'Pure natural minor cycle — all 3 chords are minor (i, iv, v).',
        realLife: 'Dark moody lo-fi, classic minor hip-hop loops.'
      },
      {
        id: 'prog_major_basic',
        label: 'I → IV → V → I (Major Cadence)',
        chords: [[0,4,7], [5,9,12], [7,11,14], [0,4,7]],
        tip: 'Bright baseline cadence: Home → Away → Tension → Home.',
        realLife: 'The baseline every swapped chord is measured against.'
      },
      {
        id: 'prog_251',
        label: 'ii7 → V7 → Imaj7 (Jazz / Neo-Soul)',
        chords: [[2,5,9,12], [7,11,14,17], [0,4,7,11], [0,4,7,11]],
        tip: 'Smooth circle-of-5ths gravity: minor 7 → dominant 7 tension → lush maj7 home.',
        realLife: 'Frank Ocean, Tyler the Creator "IGOR" / "Flower Boy", J Dilla & Nujabes samples.'
      }
    ],

    // 3) Modes in REAL Musical Context (Bass + Modal Vamp + Melodic Phrase)
    modes: [
      {
        id: 'ionian', label: 'Ionian (Major)', compare: 'major',
        semis: [0, 2, 4, 5, 7, 9, 11, 12],
        vamp: [[0, 4, 7, 11], [5, 9, 12, 16], [0, 4, 7, 11]],
        phrase: [0, 4, 5, 7, 11, 12, 7, 4],
        tip: 'Pure bright Major — natural 3, natural 4, natural 7.',
        realLife: 'Frank Ocean "Pink + White", Beatles "Let It Be", classic pop/soul.'
      },
      {
        id: 'dorian', label: 'Dorian (Minor + nat 6)', compare: 'minor',
        semis: [0, 2, 3, 5, 7, 9, 10, 12],
        vamp: [[0, 3, 7, 10], [5, 9, 12, 15], [0, 3, 7, 10]],
        phrase: [0, 3, 7, 9, 10, 9, 7, 3],
        tip: 'Minor base, but the natural 6 gives a cool, bright IV chord lift.',
        realLife: 'Daft Punk "Get Lucky", Miles Davis "So What", Pink Floyd "Another Brick in the Wall", MOND.'
      },
      {
        id: 'phrygian', label: 'Phrygian (Minor + b2)', compare: 'minor',
        semis: [0, 1, 3, 5, 7, 8, 10, 12],
        vamp: [[0, 3, 7, 10], [1, 5, 8, 12], [0, 3, 7, 10]],
        phrase: [0, 1, 3, 5, 3, 1, 0],
        tip: 'Dark half-step crunch right above the root (1 ↔ b2).',
        realLife: 'Travis Scott "Goosebumps", Playboi Carti dark loops, MF DOOM, Opium trap.'
      },
      {
        id: 'lydian', label: 'Lydian (Major + #4)', compare: 'major',
        semis: [0, 2, 4, 6, 7, 9, 11, 12],
        vamp: [[0, 4, 7, 11], [2, 6, 9, 13], [0, 4, 7, 11]],
        phrase: [0, 4, 6, 7, 11, 7, 6, 4],
        tip: 'Major base with a dreamy, floating #4 that never wants to fall.',
        realLife: 'Tame Impala "Apocalypse Dreams", Fleetwood Mac "Dreams", film sci-fi scores.'
      },
      {
        id: 'mixolydian', label: 'Mixolydian (Major + b7)', compare: 'major',
        semis: [0, 2, 4, 5, 7, 9, 10, 12],
        vamp: [[0, 4, 7, 10], [-2, 2, 5, 9], [0, 4, 7, 10]],
        phrase: [0, 4, 7, 10, 9, 7, 4],
        tip: 'Major chord base with a rebellious b7 (I → bVII rock/psych bounce).',
        realLife: 'Tame Impala "Elephant" / "Feels Like We Only Go Backwards", Beatles "Norwegian Wood".'
      },
      {
        id: 'aeolian', label: 'Aeolian (Natural Minor)', compare: 'minor',
        semis: [0, 2, 3, 5, 7, 8, 10, 12],
        vamp: [[0, 3, 7], [-4, 0, 3], [-2, 2, 5]],
        phrase: [0, 3, 5, 7, 8, 7, 3, 0],
        tip: 'Standard minor — has b3, b6, b7 (no b2 crunch, no bright nat 6).',
        realLife: 'Metro Boomin, The Weeknd, Billie Eilish, 80% of modern hip-hop.'
      },
      {
        id: 'hijaz', label: 'Phrygian Dominant (Hijaz)', compare: 'minor',
        semis: [0, 1, 4, 5, 7, 8, 10, 12],
        vamp: [[0, 4, 7, 10], [1, 5, 8, 12], [0, 4, 7, 10]],
        phrase: [0, 1, 4, 5, 4, 1, 0],
        tip: 'Phrygian b2 + MAJOR 3rd = dramatic 3-semitone leap (b2 → 3).',
        realLife: 'Arabic Maqam Hijaz, Marwan Pablo / Egyptian trap, Pulp Fiction "Misirlou".'
      }
    ],

    // 4) Chords & Intervals (Voiced on Rhodes)
    chords: [
      { id: 'maj', label: 'Major Triad (1–3–5)', semis: [0, 4, 7], tip: '4 + 3 semitones. Clean, bright, stable.', realLife: 'Pop & rock backbone.' },
      { id: 'min', label: 'Minor Triad (1–b3–5)', semis: [0, 3, 7], tip: '3 + 4 semitones. Serious, dark, grounded.', realLife: 'Trap & hip-hop core.' },
      { id: 'dim', label: 'Diminished (1–b3–b5)', semis: [0, 3, 6], tip: '3 + 3 semitones. Tight, tense, unstable.', realLife: 'Horror/drill passing chords.' },
      { id: 'sus2', label: 'Sus2 (1–2–5)', semis: [0, 2, 7], tip: 'No 3rd — open, floating, neither major nor minor.', realLife: 'Dark ambient trap pads, Travis Scott.' },
      { id: 'maj7', label: 'Major 7th (1–3–5–7)', semis: [0, 4, 7, 11], tip: 'Dreamy, nostalgic, lush half-step shimmer at top.', realLife: 'Tame Impala, Frank Ocean, Lo-Fi.' },
      { id: 'min7', label: 'Minor 7th (1–b3–5–b7)', semis: [0, 3, 7, 10], tip: 'Smooth, cool, zero harshness.', realLife: 'Boom-bap, R&B, House stabs, MOND.' },
      { id: 'dom7', label: 'Dominant 7th (1–3–5–b7)', semis: [0, 4, 7, 10], tip: 'Major bottom + b7 tritone tension — wants to move.', realLife: 'Funk, Blues, Jazz ii–V–I, Neo-Soul.' },
      { id: 'min9', label: 'Minor 9th (1–b3–5–b7–9)', semis: [0, 3, 7, 10, 14], tip: 'Expensive, dark-velvet R&B/Neo-Soul color.', realLife: 'SZA, Frank Ocean, Kaytranada, Drake OVO pads.' }
    ]
  };

  // Curated Deck (~75+ ultra-high-ROI cards with realLife song examples)
  const DECK = [
    // =====================================================
    // 1. GRAMMAR (Basics, Semitones, Intervals, Scales, Keys)
    // =====================================================
    {
      id: 'gr_01', category: 'grammar',
      q: 'Which two pairs of natural notes have NO black key between them (only 1 semitone apart)?',
      a: 'B–C and E–F.\n\nEvery other adjacent natural pair (C–D, D–E, F–G, G–A, A–B) is a whole step (2 semitones).',
      hint: 'Think of the piano gaps: "Big Cats Eat Fish".',
      realLife: 'E → F is literally the 1-semitone Phrygian tension in your Opium Float palette.'
    },
    {
      id: 'gr_02', category: 'grammar',
      q: 'Major scale step formula (Whole / Half steps)?',
      a: 'W  W  H  W  W  W  H\n\nSemitones from root: 0, 2, 4, 5, 7, 9, 11, 12.',
      hint: 'Two wholes, half, three wholes, half.'
    },
    {
      id: 'gr_03', category: 'grammar',
      q: 'Natural minor scale step formula & degrees compared to Major?',
      a: 'Steps: W  H  W  W  H  W  W\nDegrees vs Major: 1  2  b3  4  5  b6  b7\n\nLower 3, 6, and 7 by 1 semitone.',
      hint: 'Same notes as starting a major scale on degree 6.',
      realLife: 'Default scale of Metro Boomin, The Weeknd ("Blinding Lights" synth), and 80% of modern hip-hop.'
    },
    {
      id: 'gr_04', category: 'grammar',
      q: 'Contrast: Relative keys vs. Parallel keys?',
      a: 'Relative = SAME notes, NEW home (e.g., C major & A minor).\nParallel = SAME home, NEW notes (e.g., C major & C minor).',
      hint: 'Relative shares the key signature; Parallel shares the root note.',
      realLife: 'Borrowed chords (like Fm in C major) ALWAYS come from the PARALLEL key — same root, darker notes.'
    },
    {
      id: 'gr_05', category: 'grammar',
      q: 'Fast rule to find the Relative Minor of any Major key (and vice versa)?',
      a: 'Major → Relative Minor: go DOWN 3 semitones (or up to degree 6).\nMinor → Relative Major: go UP 3 semitones (or up to degree b3).\n\nExample: C major ↔ A minor; E major ↔ C# minor.',
      hint: 'Always a minor 3rd (3 semitones) apart.'
    },
    {
      id: 'gr_06', category: 'grammar',
      q: 'How many semitones is a Minor 2nd (b2) vs. Major 2nd (2)?',
      a: 'Minor 2nd (b2) = 1 semitone (half step — Phrygian tension).\nMajor 2nd (2) = 2 semitones (whole step).',
      hint: '1 = adjacent key; 2 = skip one key.',
      realLife: 'Minor 2nd = Jaws theme & Travis Scott "Goosebumps" bass drop (E → F).',
      audio: { type: 'interval', root: 60, semis: 1 }
    },
    {
      id: 'gr_07', category: 'grammar',
      q: 'How many semitones is a Minor 3rd (b3) vs. Major 3rd (3)?',
      a: 'Minor 3rd (b3) = 3 semitones.\nMajor 3rd (3) = 4 semitones.\n\nThis single semitone decides whether a scale or chord is minor or major.',
      hint: 'Minor = 3, Major = 4.',
      audio: { type: 'interval', root: 60, semis: 3 }
    },
    {
      id: 'gr_08', category: 'grammar',
      q: 'How many semitones are Perfect 4th (4), Tritone (#4/b5), and Perfect 5th (5)?',
      a: 'Perfect 4th = 5 semitones\nTritone (#4 / b5) = 6 semitones (exact midpoint of the octave)\nPerfect 5th = 7 semitones',
      hint: '5 – 6 – 7 semitones.',
      realLife: 'Tritone (6) = Simpsons theme opening & dark horror/drill tension. Perfect 5th (7) = Star Wars / power chords.',
      audio: { type: 'interval', root: 60, semis: 7 }
    },
    {
      id: 'gr_09', category: 'grammar',
      q: 'How many semitones are Minor 6th (b6) vs. Major 6th (6)?',
      a: 'Minor 6th (b6) = 8 semitones (natural minor).\nMajor 6th (6) = 9 semitones (major & Dorian).',
      hint: 'Just above the 5th (7): +1 = b6 (8), +2 = nat 6 (9).',
      realLife: 'The b6 → 5 half-step drop is why dark trap melodies (Metro Boomin, Future) sound heavy and tragic.',
      audio: { type: 'interval', root: 60, semis: 8 }
    },
    {
      id: 'gr_10', category: 'grammar',
      q: 'How many semitones are Minor 7th (b7) vs. Major 7th (7)?',
      a: 'Minor 7th (b7) = 10 semitones (2 below octave).\nMajor 7th (7) = 11 semitones (1 below octave — leading tone).',
      hint: 'Count backwards from 12 (octave): 11 = maj7, 10 = b7.',
      audio: { type: 'interval', root: 60, semis: 10 }
    },
    {
      id: 'gr_11', category: 'grammar',
      q: 'Interval Inversion Rule: if you flip an interval upside down, what do the numbers add up to?',
      a: 'Semitones add to 12. Scale-number names add to 9. Quality flips (Major ↔ Minor, Aug ↔ Dim, Perfect stays Perfect).\n\nExample: Major 3rd (4) inverted = Minor 6th (8). Perfect 5th (7) inverted = Perfect 4th (5).',
      hint: '4 + 8 = 12; 3 + 6 = 9.'
    },
    {
      id: 'gr_12', category: 'grammar',
      q: 'Order of Sharps & Order of Flats (Circle of 5ths shortcut)?',
      a: 'Sharps: F  C  G  D  A  E  B  (up by 5ths)\nFlats:  B  E  A  D  G  C  F  (exact reverse, up by 4ths)',
      hint: 'Father Charles Goes Down And Ends Battle.'
    },
    {
      id: 'gr_13', category: 'grammar',
      q: 'Fast rule to name a Major key from its sharps or flats?',
      a: 'Sharps: go UP 1 semitone from the LAST sharp (e.g., F#, C#, G# → A major).\nFlats: take the SECOND-TO-LAST flat (e.g., Bb, Eb, Ab → Eb major; 1 flat = F major).',
      hint: 'Sharps = last + 1 semi. Flats = penultimate flat.'
    },
    {
      id: 'gr_14', category: 'grammar',
      q: 'Harmonic Minor vs. Natural Minor: what is the ONLY changed note, and why does it exist?',
      a: 'Harmonic Minor raises the b7 to a natural 7 (1  2  b3  4  5  b6  7).\n\nWhy: it creates a half-step leading tone into the root, turning the minor v chord into a strong Major V (or V7) dominant chord.',
      hint: 'Raises the 7th by 1 semitone → creates the V chord in minor.',
      realLife: 'Used in UK Drill piano loops, classical rap samples (Nas, 50 Cent), and dramatic Arabic melodies.',
      audio: { type: 'scale', root: 57, semis: [0, 2, 3, 5, 7, 8, 11, 12] }
    },
    {
      id: 'gr_15', category: 'grammar',
      q: 'Melodic Minor (jazz/modern ascending) compared to Major?',
      a: '1  2  b3  4  5  6  7\n\nIt is just a Major scale with a flat 3rd (or Natural Minor with raised 6 and 7).',
      hint: 'Only ONE note differs from Major: the b3.'
    },

    // =====================================================
    // 2. MODES & PRODUCER PALETTES
    // =====================================================
    {
      id: 'md_01', category: 'modes',
      q: 'What is the brightness order of all 7 modes (brightest → darkest)?',
      a: 'L I M D A P L\nLydian → Ionian → Mixolydian → Dorian → Aeolian → Phrygian → Locrian\n\nEach step down lowers ONE note by a semitone (#4 → 4, 7 → b7, 3 → b3, 6 → b6, 2 → b2, 5 → b5).',
      hint: 'LIMDAPL — each step adds one flat.'
    },
    {
      id: 'md_02', category: 'modes',
      q: 'Mode Method #1 (Parallel / Alteration): how do you build any mode directly from Major or Natural Minor?',
      a: 'Major family (have natural 3):\n• Lydian = Major + #4\n• Ionian = Major\n• Mixolydian = Major + b7\n\nMinor family (have b3):\n• Dorian = Natural Minor + nat 6\n• Aeolian = Natural Minor\n• Phrygian = Natural Minor + b2\n• Locrian = Natural Minor + b2, b5',
      hint: 'Pick Major or Minor first, then change ONE note (two for Locrian).'
    },
    {
      id: 'md_03', category: 'modes',
      q: 'Mode Method #2 (Parent Major): how do you find the notes of E Dorian or F# Phrygian by counting inside a parent Major scale?',
      a: 'Match the mode’s degree number to the parent Major scale:\n1=Ionian, 2=Dorian, 3=Phrygian, 4=Lydian, 5=Mixolydian, 6=Aeolian, 7=Locrian.\n\nExample inside D Major (D E F# G A B C#):\n• Degree 2 = E → E Dorian uses D Major’s notes.\n• Degree 3 = F# → F# Phrygian uses D Major’s notes.',
      hint: 'Count inside D major: 2 = E Dorian, 3 = F# Phrygian.'
    },
    {
      id: 'md_04', category: 'modes',
      q: 'Dorian: rotated W/H pattern, formula, and the ONE note that separates it from Natural Minor?',
      a: 'Steps: W  H  W  W  W  H  W\nFormula: 1  2  b3  4  5  6  b7\nSignature vs Minor: natural 6 (creates a major IV chord over a minor i).',
      hint: 'Degree 2 of parent major. Think F# Dorian = Pigeon Dark.',
      realLife: 'Daft Punk "Get Lucky" (Bm7 → E), Pink Floyd "Breathe", MOND / Muhab cool-dark grooves.',
      audio: { type: 'scale', root: 54, semis: [0, 2, 3, 5, 7, 9, 10, 12] }
    },
    {
      id: 'md_05', category: 'modes',
      q: 'Phrygian: rotated W/H pattern, formula, and the ONE note that separates it from Natural Minor?',
      a: 'Steps: H  W  W  W  H  W  W\nFormula: 1  b2  b3  4  5  b6  b7\nSignature vs Minor: flat 2 (b2) — immediate half-step above root (creates the i–bII movement).',
      hint: 'Degree 3 of parent major. Think E Phrygian = Opium Float.',
      realLife: 'Travis Scott "Goosebumps", Playboi Carti / Opium dark loops, MF DOOM, Sofaygo.',
      audio: { type: 'scale', root: 52, semis: [0, 1, 3, 5, 7, 8, 10, 12] }
    },
    {
      id: 'md_06', category: 'modes',
      q: 'Lydian: rotated W/H pattern, formula, and the ONE note that separates it from Major?',
      a: 'Steps: W  W  W  H  W  W  H\nFormula: 1  2  3  #4  5  6  7\nSignature vs Major: sharp 4 (#4) — creates a bright major II chord (I–II vamp).',
      hint: 'Degree 4 of parent major. Think A Lydian = Parker Room.',
      realLife: 'Tame Impala "Apocalypse Dreams", Fleetwood Mac "Dreams" (Fmaj7 → G), E.T. / sci-fi cinema.',
      audio: { type: 'scale', root: 57, semis: [0, 2, 4, 6, 7, 9, 11, 12] }
    },
    {
      id: 'md_07', category: 'modes',
      q: 'Mixolydian: rotated W/H pattern, formula, and the ONE note that separates it from Major?',
      a: 'Steps: W  W  H  W  W  H  W\nFormula: 1  2  3  4  5  6  b7\nSignature vs Major: flat 7 (b7) — creates the major I–bVII vamp.',
      hint: 'Degree 5 of parent major.',
      realLife: 'Tame Impala "Feels Like We Only Go Backwards" / "Elephant", Beatles "Norwegian Wood", Guns N’ Roses "Sweet Child O’ Mine".',
      audio: { type: 'scale', root: 55, semis: [0, 2, 4, 5, 7, 9, 10, 12] }
    },
    {
      id: 'md_08', category: 'modes',
      q: 'Locrian: formula and why is it rarely used as a stable home key?',
      a: 'Formula: 1  b2  b3  4  b5  b6  b7\n\nIts tonic chord is diminished (1–b3–b5), so there is no stable Perfect 5th to anchor home.',
      hint: 'The only mode with a b5.',
      realLife: 'Björk "Army of Me" (rare real-world example of a Locrian bass riff).'
    },
    {
      id: 'md_09', category: 'modes',
      q: 'Spell F# Dorian (Pigeon Dark palette) and name its parent Major key + signature note.',
      a: 'Notes: F#  G#  A  B  C#  D#  E\nParent Major: E Major (F# is degree 2)\nSignature note: D# (natural 6) → gives you B major / B7 (IV) next to F#m7 (i).',
      hint: 'Go down 1 whole step from F# to find parent major (E).'
    },
    {
      id: 'md_10', category: 'modes',
      q: 'Spell E Phrygian (Opium Float palette) and name its parent Major key + signature chord move.',
      a: 'Notes: E  F  G  A  B  C  D (all white keys!)\nParent Major: C Major (E is degree 3)\nSignature move: Em → Fmaj7 (i → bII).',
      hint: 'Degree 3 of C major = all white keys starting on E.'
    },
    {
      id: 'md_11', category: 'modes',
      q: 'Spell A Lydian (Parker Room palette) and name its parent Major key + signature chord move.',
      a: 'Notes: A  B  C#  D#  E  F#  G#\nParent Major: E Major (A is degree 4)\nSignature move: Amaj7 → B (I → II) using the #4 (D#).',
      hint: 'A major has F#, C#, G# — raise the 4th (D → D#).'
    },
    {
      id: 'md_12', category: 'modes',
      q: 'Why does playing C major notes over a D bass sound like D Dorian, NOT C major?',
      a: 'Mode = scale notes + tonal center (drone/bass/root).\n\nIf you keep resolving to C, your ear hears C Ionian. If the bass and phrasing anchor on D, every note is measured against D → D Dorian.',
      hint: 'The bass/tonic defines the mode, not just the set of notes.'
    },
    {
      id: 'md_13', category: 'modes',
      q: 'Phrygian Dominant (5th mode of Harmonic Minor): formula and where do you hear it?',
      a: 'Formula: 1  b2  3  4  5  b6  b7\n(Phrygian with a MAJOR 3rd instead of b3).\n\nIconic 3-semitone leap between b2 and natural 3.',
      hint: 'Arabic Maqam Hijaz.',
      realLife: 'Marwan Pablo / Egyptian trap hooks, "Misirlou" (Pulp Fiction), Flamenco & psychedelic desert rock.',
      audio: { type: 'scale', root: 52, semis: [0, 1, 4, 5, 7, 8, 10, 12] }
    },

    // =====================================================
    // 3. HARMONY (Chords, 7ths/9ths, Functions, Borrowed)
    // =====================================================
    {
      id: 'hm_01', category: 'harmony',
      q: 'Semitone recipes for all 4 triads (Major, Minor, Diminished, Augmented)?',
      a: 'Major:      0 – 4 – 7  (M3 + m3)\nMinor:      0 – 3 – 7  (m3 + M3)\nDiminished: 0 – 3 – 6  (m3 + m3)\nAugmented:  0 – 4 – 8  (M3 + M3)',
      hint: 'Stack 3s (minor) and 4s (major).'
    },
    {
      id: 'hm_02', category: 'harmony',
      q: 'Semitone recipes for the 4 core 7th chords (maj7, min7, dom7, m7b5)?',
      a: 'maj7: 0 – 4 – 7 – 11  (Major triad + maj 7)\nmin7: 0 – 3 – 7 – 10  (Minor triad + b7)\ndom7: 0 – 4 – 7 – 10  (Major triad + b7)\nm7b5: 0 – 3 – 6 – 10  (Dim triad + b7)',
      hint: 'maj7 has 11; the other three have 10 (b7).'
    },
    {
      id: 'hm_03', category: 'harmony',
      q: 'What is a 9th chord (maj9 / min9) and the fastest way to voice it cleanly?',
      a: 'A 7th chord + the 2nd degree up an octave (14 semitones from root).\n\nFast piano-roll hack: play a min7/maj7, then add the note 2 semitones above the root (or drop the 5th so it doesn’t get muddy).',
      hint: '9 = 2 an octave higher. Dropping the 5th keeps voicings clean.',
      realLife: 'Frank Ocean "Nights", SZA "Snooze", Drake OVO underwater Rhodes pads, Kaytranada.',
      audio: { type: 'chord', notes: [54, 57, 61, 64, 68] }
    },
    {
      id: 'hm_04', category: 'harmony',
      q: 'Diatonic triads in ANY Major key (Roman numerals)?',
      a: 'I   ii   iii   IV   V   vi   vii°\n\nMajor: I, IV, V\nMinor: ii, iii, vi\nDiminished: vii°',
      hint: '1-4-5 are Major; 2-3-6 are minor; 7 is dim.'
    },
    {
      id: 'hm_05', category: 'harmony',
      q: 'Diatonic triads in ANY Natural Minor key (Roman numerals)?',
      a: 'i   ii°   bIII   iv   v   bVI   bVII\n\nMinor: i, iv, v\nMajor: bIII, bVI, bVII\nDiminished: ii°',
      hint: 'Same order as Major starting on vi.'
    },
    {
      id: 'hm_06', category: 'harmony',
      q: 'What are the 3 harmonic functions and which chords belong to each (Major)?',
      a: 'Tonic (home/rest): I, vi, iii\nPredominant (moves away / builds): IV, ii\nDominant (max tension → pulls to I): V, vii°',
      hint: 'Standard gravity: Tonic → Predominant → Dominant → Tonic.'
    },
    {
      id: 'hm_07', category: 'harmony',
      q: 'In G minor, why are D major (V) and F#° (vii°) NOT really "borrowed from G major"?',
      a: 'They come directly from G Harmonic Minor (raised 7th = F#).\n\nUsing V and vii° in a minor key is standard minor-key harmony, not modal interchange from parallel major.',
      hint: 'Remember: Harmonic minor exists specifically to create V and vii°.'
    },
    {
      id: 'hm_08', category: 'harmony',
      q: 'What is a Borrowed Chord (Modal Interchange)?',
      a: 'Pulling a chord from a PARALLEL mode (same root, different scale) into your current key.\n\nMost common in Major (borrowing from parallel Minor): iv, bVI, bVII, bIII.\nExample in C major: Fm (iv), Ab (bVI), Bb (bVII).',
      hint: 'Same home, borrowed color from parallel minor/mode.',
      realLife: 'Tame Impala "Yes I’m Changing", Radiohead "Creep" (IV → iv), Frank Ocean "Self Control".'
    },
    {
      id: 'hm_09', category: 'harmony',
      q: 'Why does the borrowed iv chord (e.g., Fm → C in C major) pull so hard back to I?',
      a: 'Voice leading: the b6 (Ab) sits 1 semitone above the 5th of I (G), creating a downward half-step pull (Ab → G) while C stays common.',
      hint: 'b6 → 5 is a 1-semitone gravity drop.',
      realLife: 'Radiohead "Creep" (C → Cm → G), Beatles "In My Life", Tame Impala nostalgic lifts.',
      audio: { type: 'progression', chords: [[60,64,67],[60,65,69],[60,65,68],[60,64,67]] }
    },
    {
      id: 'hm_10', category: 'harmony',
      q: 'What is Voice Leading (the #1 rule for smooth chord progressions)?',
      a: 'Keep common tones in the same voice (same octave) and move the other notes by the smallest possible distance (1–2 semitones) using inversions.\n\nDon’t jump every chord in root position like blocks.',
      hint: 'Invert chords so top notes barely move.',
      realLife: 'Why Tyler the Creator & Frank Ocean chord progressions feel like melting butter instead of blocky MIDI.'
    },
    {
      id: 'hm_11', category: 'harmony',
      q: 'Sus2 vs. Sus4 chords: what note is removed, and what replaces it?',
      a: 'Remove the 3rd (so it is neither major nor minor):\n• sus2 = 1 – 2 – 5  (0, 2, 7)\n• sus4 = 1 – 4 – 5  (0, 5, 7)\n\nGreat for ambiguous, floating dark-trap pads.',
      hint: 'Suspended = no 3rd. Open, unresolved.',
      realLife: 'Travis Scott "90210" / Mike Dean atmospheric synth pads.',
      audio: { type: 'chord', notes: [60, 62, 67] }
    },
    {
      id: 'hm_12', category: 'harmony',
      q: 'What is a Secondary Dominant (e.g., V/vi or V/V)?',
      a: 'Temporarily treating another diatonic chord as a mini-tonic and putting ITS dominant V7 right before it.\n\nExample in C major: E7 (V/vi) → Am (vi), or D7 (V/V) → G (V).',
      hint: 'Ask: "What is 5 notes up from my target chord?" Make it a dominant 7th.',
      realLife: 'Radiohead "Creep" (B7 → C), Frank Ocean "Thinking Bout You", Neo-Soul turnarounds.'
    },
    {
      id: 'hm_13', category: 'harmony',
      q: 'What is a Slash Chord (e.g., C/E or F/G) and why do R&B/Psych producers love IV/V?',
      a: 'Slash chord = Chord on top / Bass note on bottom.\n• C/E = C major triad with E in the bass (1st inversion).\n• F/G (IV over V bass) = instant lush G9sus4 gospel/R&B/Tame Impala tension chord.',
      hint: 'Left of slash = chord; right of slash = lowest bass note.',
      realLife: 'Tame Impala, Frank Ocean, Gospel R&B pre-choruses.'
    },
    {
      id: 'hm_14', category: 'harmony',
      q: 'What is a Chromatic Mediant (e.g., Am → Fm or C → Eb) and what does it do?',
      a: 'Two chords of the same quality whose roots are a 3rd apart (3 or 4 semitones), sharing 1 common tone while shifting out of the key.\n\nInstant cinematic / psychedelic / dark shift.',
      hint: 'Root moves by 3 or 4 semitones, keeping major→major or minor→minor.',
      realLife: 'Hans Zimmer scores, Tame Impala "Let It Happen" bridge, Radiohead, dark psychedelic trap.',
      audio: { type: 'progression', chords: [[57,60,64],[53,56,60]] }
    },
    {
      id: 'hm_15', category: 'harmony',
      q: 'What is the Andalusian Cadence (Roman numerals) and why does it feel so dramatic?',
      a: 'i → bVII → bVI → V (e.g., Am → G → F → E).\n\nThe bass walks straight down by steps (A → G → F → E) and lands on a tense Harmonic Minor Major V chord.',
      hint: '4-chord descending bassline in minor ending on Major V.',
      realLife: '"Hit the Road Jack", Flamenco, UK Drill samples, Arabic pop/trap hooks.',
      audio: { type: 'progression', chords: [[57,60,64],[55,59,62],[53,57,60],[52,56,59]] }
    },

    // =====================================================
    // 4. RHYTHM & GROOVE
    // =====================================================
    {
      id: 'rh_01', category: 'rhythm',
      q: 'How do you count 8th notes vs. 16th notes vs. 8th-note triplets in 4/4?',
      a: '8ths:      1  &  2  &  3  &  4  &  (8 per bar)\n16ths:     1 e & a  2 e & a  3 e & a  4 e & a  (16 per bar)\nTriplets:  1 trip let  2 trip let  3 trip let  4 trip let  (12 per bar)',
      hint: '8 / 16 / 12 subdivisions per bar.'
    },
    {
      id: 'rh_02', category: 'rhythm',
      q: 'Half-time vs. Double-time: why does 140 BPM trap feel like 70 BPM?',
      a: 'Snare placement controls perceived speed:\n• Normal 4/4 (70 BPM): snare hits on beats 2 & 4.\n• Half-time (140 BPM): snare hits once per bar on beat 3.\n\nSame pulse, but 140 BPM gives twice the hi-hat grid resolution.',
      hint: 'Snare on 2 & 4 = normal. Snare on 3 = half-time.',
      realLife: 'Almost every modern trap track (Future, Carti, Travis, Metro Boomin) is programmed at 130–160 BPM half-time.'
    },
    {
      id: 'rh_03', category: 'rhythm',
      q: 'What is Swing % actually doing to notes on the grid?',
      a: 'It delays every EVEN subdivision (the "&" in 8th swing, or "e" and "a" in 16th swing) while keeping downbeats locked.\n\n• 50% = robotic straight\n• 56–62% = classic MPC / boom-bap / J Dilla pocket\n• 66.7% = exact triplet shuffle',
      hint: '50% straight, ~60% MPC groove, 66.7% triplet.',
      realLife: 'J Dilla "Donuts", Kaytranada house-bounce, classic 90s East Coast hip-hop.'
    },
    {
      id: 'rh_04', category: 'rhythm',
      q: 'What is the Tresillo (3-3-2) rhythm and why does it show up everywhere?',
      a: 'Dividing 8 pulses into 3 + 3 + 2 (steps 1, 4, 7 on an 8-step grid).\n\nCreates built-in forward momentum without feeling off-grid.',
      hint: 'Count: 1-2-3, 1-2-3, 1-2.',
      realLife: 'Pop Smoke "Dior" hi-hats, Burna Boy / Afrobeats rimshot, Ed Sheeran "Shape of You", Reggaeton.'
    },
    {
      id: 'rh_05', category: 'rhythm',
      q: 'What is Syncopation?',
      a: 'Accenting a weak beat or off-beat (an "&", "e", or "a") and leaving the strong downbeat empty or tied over.\n\nCreates bounce because your body expects the downbeat and gets surprised slightly early or late.',
      hint: 'Emphasis where the metronome ISN’T clicking.'
    },
    {
      id: 'rh_06', category: 'rhythm',
      q: 'What is a 3:2 Polyrhythm (Hemiola) and how do you tap it with two hands?',
      a: '3 evenly spaced hits in the exact same time as 2 evenly spaced hits.\n\nMnemonic phrase: "NOT  dif-fi-cult" (Both – Right – Left – Right).\nCommon grid: 6 subdivisions → Hand A hits 1, 3, 5; Hand B hits 1, 4.',
      hint: 'LCM of 3 and 2 is 6: hit (1,3,5) against (1,4).'
    },
    {
      id: 'rh_07', category: 'rhythm',
      q: 'Microtiming (Pocket): what happens when you nudge the snare slightly LATE vs. slightly EARLY?',
      a: 'Slightly LATE (behind the beat, +5 to +20ms): heavy, laid-back, head-nod feel.\nSlightly EARLY (ahead of the beat): urgent, anxious, energetic, driving feel.',
      hint: 'Late = heavy & relaxed. Early = urgent & pushing.',
      realLife: 'Lucki, J Dilla, and D’Angelo drag the snare late; Punk & Drum-and-Bass push slightly early.'
    },
    {
      id: 'rh_08', category: 'rhythm',
      q: 'What is the difference between 3/4 time and 6/8 time?',
      a: '3/4 = THREE groups of 2 (ONE-and, TWO-and, THREE-and) → waltz feel.\n6/8 = TWO groups of 3 (ONE-two-three, FOUR-five-six) → swaying compound feel.',
      hint: '3/4 feels like 3 beats; 6/8 feels like 2 big triplet beats.',
      realLife: '6/8: Alicia Keys "Fallin’", The Weeknd "Earned It", Metallica "Nothing Else Matters".'
    },
    {
      id: 'rh_09', category: 'rhythm',
      q: 'What are Ghost Notes on drums and why do they make loops sound human?',
      a: 'Very quiet (low velocity) snare or percussion hits tucked between main accents.\n\nYou barely hear them consciously, but muting them makes the groove immediately feel stiff and empty.',
      hint: 'Low-velocity filler hits that create pocket.',
      realLife: 'Tame Impala dry acoustic drums, J Dilla boom-bap, funk breaks (Amen / Clyde Stubblefield).'
    },
    {
      id: 'rh_10', category: 'rhythm',
      q: 'Contrast: Hi-hat triplet rolls vs. 32nd-note straight rolls in Trap?',
      a: '32nd straight rolls = mechanical machine-gun stutter (divides beat by 8).\nTriplet rolls (1/6 or 1/12 step) = rolling, bouncy, cascading feel (divides beat by 3 or 6).',
      hint: 'Straight = sharp/stutter. Triplet = rolling/bouncy.'
    },

    // =====================================================
    // 5. GENRES & PRODUCTION SIGNATURES
    // =====================================================
    {
      id: 'gn_01', category: 'genres',
      q: 'Identify the genre: 135–160 BPM half-time, distorted/detuned synth leads or ambient pads, heavy clipped 808s, minimal Phrygian/minor 2-chord loops.',
      a: 'Opium / Rage / Dark Trap (Playboi Carti, Ken Carson, Sofaygo, Lucki).\n\nKey traits: half-time snare on 3, Phrygian b2 or dark minor root-b6-b7 movement, sparse drums leaving space for 808 + synth texture.',
      hint: 'Half-time 140s + distorted 808s + hypnotic 2-bar loop.'
    },
    {
      id: 'gn_02', category: 'genres',
      q: 'Identify the genre: 80–96 BPM, swung 16ths (~60%), dusty sample chops, snare on 2 & 4, unquantized kick pickups.',
      a: 'Boom-Bap / Lo-Fi Hip-Hop (J Dilla, Madlib, Alchemist, Griselda).\n\nKey traits: normal-time snare on 2 & 4, jazz/soul minor 7th/9th chops, warm saturation, late snare pocket.',
      hint: '88 BPM + MPC swing + snare on 2 & 4.'
    },
    {
      id: 'gn_03', category: 'genres',
      q: 'Identify the genre: 138–146 BPM, 3-3-2 Tresillo hi-hats, sliding/gliding 808s across octaves, snare often shifted to beat 4.',
      a: 'UK Drill (and NY Drill — Pop Smoke, Central Cee, Headie One).\n\nKey traits: unmistakable 3-3-2 hat bounce, portamento 808 slides, dark Phrygian or harmonic minor piano/strings.',
      hint: '3-3-2 hats + sliding 808s + delayed snare.'
    },
    {
      id: 'gn_04', category: 'genres',
      q: 'Identify the genre: 80–115 BPM, dry punchy acoustic drums with heavy compression/flanger, warm Rhodes/Juno chords, Lydian/Mixolydian maj7 & borrowed iv moves.',
      a: 'Psychedelic Pop / Psych Rock (Tame Impala / Kevin Parker).\n\nKey traits: phaser/chorus movement, melodic basslines, Lydian #4 and borrowed minor iv/bVI shifts, dry tight snare.',
      hint: 'Think Parker Room palette.'
    },
    {
      id: 'gn_05', category: 'genres',
      q: 'Identify the genre: 120–128 BPM, kick on every beat (1-2-3-4), open hat on every "&", clap on 2 & 4, 9th/min7 chord stabs.',
      a: 'House (Deep / Classic / Tech House — Kaytranada, Daft Punk, Disclosure).\n\nContrast with UK Garage (130–136 BPM): Garage removes beats 2 & 4 from the kick ("2-step") and swings the 16ths heavily.',
      hint: '4-on-the-floor kick + offbeat open hat.'
    },
    {
      id: 'gn_06', category: 'genres',
      q: 'Identify the genre: 70–95 BPM (or 140 half-time), minor 9th/11th chords, lush Rhodes/guitar, swung laid-back drums, secondary dominants & chromatic bass walks.',
      a: 'Neo-Soul / Alternative R&B (Frank Ocean, SZA, D’Angelo, Steve Lacy).\n\nKey traits: extended chords (m9, maj9, 13ths), slash chords (IV/V), heavy pocket/microtiming.',
      hint: 'Extended chords (9ths/11ths) + heavy late pocket.'
    },
    {
      id: 'gn_07', category: 'genres',
      q: 'Identify the genre: 130–150 BPM half-time, dark Dorian or Phrygian Dominant (Hijaz) melodies, moody atmospheric pads, trap 808s mixed with Middle Eastern phrasing.',
      a: 'Egyptian Dark Trap / Alternative Arab Rap (MOND, Muhab, Marwan Pablo, Abyusif).\n\nKey traits: F# Dorian / Phrygian / Hijaz intervals, moody vocal-centric space, dark cinematic synth/oud textures.',
      hint: 'Think Pigeon Dark palette.'
    },
    {
      id: 'gn_08', category: 'genres',
      q: 'How do you quickly tell Techno (130–145) vs. House (120–128) vs. Drum & Bass (170–175) apart in 5 seconds?',
      a: '• House (120–128): 4-on-the-floor, soulful/funky swing, off-beat hats, chords/vocals.\n• Techno (130–145): 4-on-the-floor, hypnotic, minimal/industrial, rumble sub, less chord focus.\n• Drum & Bass (170–175): fast breakbeats (Amen/two-step snare), sub basslines.',
      hint: 'Listen to BPM + kick pattern (4-on-floor vs breakbeat).'
    },

    // =====================================================
    // 6. EAR TRAINING & FINDING KEYS BY EAR
    // =====================================================
    {
      id: 'ea_01', category: 'ear_keys',
      q: 'What is the 3-step method to find ANY song’s key by ear (even on cheap speakers)?',
      a: '1. Hum/sing the ONE note that feels like "home" (where the song could end right now). Match that note on the Pocket Keys = Tonic.\n2. Test 3 semitones up (b3 = minor) vs. 4 semitones up (3 = major).\n3. Test the signature color notes: b2 (Phrygian), nat 6 (Dorian), #4 (Lydian), b7 (Mixolydian).',
      hint: '1) Hum home → 2) Major or minor 3rd? → 3) Signature mode note.'
    },
    {
      id: 'ea_02', category: 'ear_keys',
      q: 'When finding a song’s key, why should you listen to the BASSLINE before the melody?',
      a: 'The melody often lands on chord extensions (3rd, 5th, 7th, 9th). The bass almost always anchors the root of each chord and resolves to the tonic at the start or end of the 4-bar loop.',
      hint: 'Bass = roots. Melody = color notes.'
    },
    {
      id: 'ea_03', category: 'ear_keys',
      q: 'LISTEN: Identify this interval (played melodically then together).',
      a: 'Minor 3rd (3 semitones) — C to Eb.\n\nFoundation of every minor chord.',
      hint: 'Darker than a Major 3rd, wider than a whole step.',
      audio: { type: 'interval', root: 60, semis: 3 }
    },
    {
      id: 'ea_04', category: 'ear_keys',
      q: 'LISTEN: Identify this interval.',
      a: 'Major 3rd (4 semitones) — C to E.\n\nFoundation of every major chord.',
      hint: 'Bright, stable major triad opening.',
      audio: { type: 'interval', root: 60, semis: 4 }
    },
    {
      id: 'ea_05', category: 'ear_keys',
      q: 'LISTEN: Identify this interval.',
      a: 'Perfect 5th (7 semitones) — C to G.\n\nPower chord interval. Hollow, rock-solid stability.',
      hint: 'Think power chord or Star Wars opening.',
      audio: { type: 'interval', root: 60, semis: 7 }
    },
    {
      id: 'ea_06', category: 'ear_keys',
      q: 'LISTEN: Identify this interval.',
      a: 'Tritone (#4 / b5, 6 semitones) — C to F#.\n\nMaximum harmonic tension — splits the octave right in half.',
      hint: 'Unstable, dissonant midpoint (Lydian #4 or Simpsons opening).',
      audio: { type: 'interval', root: 60, semis: 6 }
    },
    {
      id: 'ea_07', category: 'ear_keys',
      q: 'LISTEN: Identify this interval.',
      a: 'Minor 2nd (b2, 1 semitone) — E to F.\n\nThe Phrygian / Jaws half-step crunch.',
      hint: 'Tightest possible dissonance.',
      audio: { type: 'interval', root: 64, semis: 1 }
    },
    {
      id: 'ea_08', category: 'ear_keys',
      q: 'LISTEN: Identify this chord quality.',
      a: 'Minor 7th (min7: 1 – b3 – 5 – b7).\n\nSmooth, moody, staple of dark trap, boom-bap, and R&B.',
      hint: 'Minor base with a soft, non-clashing 7th on top.',
      audio: { type: 'chord', notes: [57, 60, 64, 67] }
    },
    {
      id: 'ea_09', category: 'ear_keys',
      q: 'LISTEN: Identify this chord quality.',
      a: 'Major 7th (maj7: 1 – 3 – 5 – 7).\n\nDreamy, floating, slight half-step shimmer between 7 and octave.',
      hint: 'Major base with a dreamy, nostalgic top note.',
      audio: { type: 'chord', notes: [57, 61, 64, 68] }
    },
    {
      id: 'ea_10', category: 'ear_keys',
      q: 'LISTEN: Identify this chord quality.',
      a: 'Dominant 7th (dom7: 1 – 3 – 5 – b7).\n\nContains a tritone between 3 and b7 → wants to pull forward and resolve.',
      hint: 'Major triad + flat 7 = tension that wants to move.',
      audio: { type: 'chord', notes: [55, 59, 62, 65] }
    },
    {
      id: 'ea_11', category: 'ear_keys',
      q: 'LISTEN: Identify this 2-chord modal vamp.',
      a: 'Phrygian vamp: i → bII (Em7 → Fmaj7).\n\nRoot moves up by just 1 semitone.',
      hint: 'Listen for the 1-semitone bass step up (Opium Float).',
      realLife: 'Travis Scott "Goosebumps" / Opium dark 2-chord loops.',
      audio: { type: 'progression', chords: [[52,55,59,62],[53,57,60,64],[52,55,59,62]] }
    },
    {
      id: 'ea_12', category: 'ear_keys',
      q: 'LISTEN: Identify this 2-chord modal vamp.',
      a: 'Dorian vamp: i → IV (F#m7 → B7).\n\nMinor tonic moving to a BRIGHT major IV chord (thanks to the natural 6).',
      hint: 'Minor home + bright major IV (Pigeon Dark).',
      realLife: 'Daft Punk "Get Lucky", Pink Floyd "Breathe", MOND vibe.',
      audio: { type: 'progression', chords: [[54,57,61,64],[59,63,66,69],[54,57,61,64]] }
    },
    {
      id: 'ea_13', category: 'ear_keys',
      q: 'LISTEN: Identify this 2-chord modal vamp.',
      a: 'Lydian vamp: I → II (Amaj7 → B).\n\nMajor tonic moving UP a whole step to another Major chord (#4 color).',
      hint: 'Bright floating major → major up a whole step (Parker Room).',
      realLife: 'Tame Impala "Apocalypse Dreams", Fleetwood Mac "Dreams".',
      audio: { type: 'progression', chords: [[57,61,64,68],[59,63,66,71],[57,61,64,68]] }
    },
    {
      id: 'ea_14', category: 'ear_keys',
      q: 'LISTEN: Identify this classic minor progression (heard in thousands of trap/rap tracks).',
      a: 'i → bVI → bVII → i (Am → F → G → Am).\n\nBass drops a major 3rd to bVI, then steps up by whole steps back home.',
      hint: 'Minor home → big drop to major bVI → step up to bVII → home.',
      realLife: 'The Weeknd, Travis Scott, countless melodic dark trap anthems.',
      audio: { type: 'progression', chords: [[57,60,64],[53,57,60],[55,59,62],[57,60,64]] }
    },
    {
      id: 'ea_15', category: 'ear_keys',
      q: 'LISTEN: Identify this classic major cadence.',
      a: 'I → IV → V → I (C → F → G → C).\n\nTonic → Predominant → Dominant → Tonic. The baseline to compare every swapped chord against.',
      hint: 'Home → Away → Tension → Home.',
      audio: { type: 'progression', chords: [[60,64,67],[65,69,72],[67,71,74],[60,64,67]] }
    }
  ];

  // Step-by-Step Progressive Parallel Ear Ladder (ONE STEP AT A TIME!)
  const DOJO_STEPS = {
    modes: [
      {
        id: 'm_step1', step: 1, title: 'Major vs. Minor',
        focus: 'Lock 3 vs. b3 on the exact same root first.',
        ids: ['ionian', 'aeolian'],
        diff: { labelA: '3 (Major)', semiA: 4, labelB: 'b3 (Minor)', semiB: 3 }
      },
      {
        id: 'm_step2', step: 2, title: 'Aeolian vs. Dorian',
        focus: 'Same minor tonic — listen ONLY for b6 (dark) vs. nat 6 (Pigeon Dark lift).',
        ids: ['aeolian', 'dorian'],
        diff: { labelA: 'b6 (Aeolian)', semiA: 8, labelB: 'nat 6 (Dorian)', semiB: 9 }
      },
      {
        id: 'm_step3', step: 3, title: 'Aeolian vs. Phrygian',
        focus: 'Same minor tonic — listen ONLY for 2 (open) vs. b2 (Opium Float half-step crunch).',
        ids: ['aeolian', 'phrygian'],
        diff: { labelA: 'nat 2 (Aeolian)', semiA: 2, labelB: 'b2 (Phrygian)', semiB: 1 }
      },
      {
        id: 'm_step4', step: 4, title: '3 Minor Modes',
        focus: 'Aeolian vs. Dorian vs. Phrygian on the same root (your main producer territory).',
        ids: ['aeolian', 'dorian', 'phrygian'],
        diff: { labelA: 'b2 (Phrygian)', semiA: 1, labelB: 'nat 6 (Dorian)', semiB: 9 }
      },
      {
        id: 'm_step5', step: 5, title: 'Major vs. Lydian',
        focus: 'Same major tonic — listen ONLY for 4 (grounded) vs. #4 (Parker Room float).',
        ids: ['ionian', 'lydian'],
        diff: { labelA: 'nat 4 (Major)', semiA: 5, labelB: '#4 (Lydian)', semiB: 6 }
      },
      {
        id: 'm_step6', step: 6, title: 'Major vs. Mixolydian',
        focus: 'Same major tonic — listen ONLY for 7 (bright pull) vs. b7 (psych/rock bounce).',
        ids: ['ionian', 'mixolydian'],
        diff: { labelA: 'nat 7 (Major)', semiA: 11, labelB: 'b7 (Mixolydian)', semiB: 10 }
      },
      {
        id: 'm_step7', step: 7, title: 'Phrygian vs. Hijaz',
        focus: 'Both have b2 — listen for b3 (dark minor) vs. nat 3 (Arabic/Hijaz leap).',
        ids: ['phrygian', 'hijaz'],
        diff: { labelA: 'b3 (Phrygian)', semiA: 3, labelB: 'nat 3 (Hijaz)', semiB: 4 }
      },
      {
        id: 'm_step8', step: 8, title: 'All 7 Modes',
        focus: 'Full parallel modal mastery across all 7 modes.',
        ids: ['ionian', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'aeolian', 'hijaz']
      }
    ],
    degrees: [
      {
        id: 'd_step1', step: 1, title: 'Tonic Triad (1, b3, 5)',
        focus: 'Start with ONLY the 3 core stable notes in a minor key.',
        ids: ['deg_1', 'deg_b3', 'deg_5'],
        diff: { labelA: 'b3', semiA: 3, labelB: '5', semiB: 7 }
      },
      {
        id: 'd_step2', step: 2, title: 'Dark Minor Core (+b6, b7)',
        focus: 'Add the two most iconic dark hip-hop / trap gravity notes (b6 and b7).',
        ids: ['deg_1', 'deg_b3', 'deg_5', 'deg_b6', 'deg_b7'],
        diff: { labelA: 'b6 (pulls to 5)', semiA: 8, labelB: 'b7', semiB: 10 }
      },
      {
        id: 'd_step3', step: 3, title: 'Full Natural Minor',
        focus: 'Add 2 and 4 to complete all 7 natural minor scale degrees.',
        ids: ['deg_1', 'deg_2', 'deg_b3', 'deg_4', 'deg_5', 'deg_b6', 'deg_b7'],
        diff: { labelA: '2', semiA: 2, labelB: '4', semiB: 5 }
      },
      {
        id: 'd_step4', step: 4, title: 'Modal Color Notes',
        focus: 'Drill the 4 signature mode notes: b2 (Phrygian), nat 6 (Dorian), #4 (Lydian), nat 7 (Harmonic).',
        ids: ['deg_b2', 'deg_6', 'deg_s4', 'deg_7'],
        diff: { labelA: 'b2 (Phrygian)', semiA: 1, labelB: '#4 (Lydian)', semiB: 6 }
      },
      {
        id: 'd_step5', step: 5, title: 'All 12 Degrees',
        focus: 'Complete functional ear mastery across every note in the octave.',
        ids: ['deg_1', 'deg_b2', 'deg_2', 'deg_b3', 'deg_3', 'deg_4', 'deg_s4', 'deg_5', 'deg_b6', 'deg_6', 'deg_b7', 'deg_7']
      }
    ],
    progressions: [
      {
        id: 'p_step1', step: 1, title: 'Modal 2-Chord Vamps',
        focus: 'Hear your 3 producer palettes side-by-side: Phrygian (i–bII), Dorian (i–IV), Lydian (I–II).',
        ids: ['prog_phrygian', 'prog_dorian', 'prog_lydian']
      },
      {
        id: 'p_step2', step: 2, title: 'Core Minor Loops',
        focus: 'Tell apart the 3 big minor progressions: i–bVI–bVII–i, Andalusian (i–bVII–bVI–V), and i–iv–v–i.',
        ids: ['prog_trap_min', 'prog_andalusian', 'prog_minor_basic']
      },
      {
        id: 'p_step3', step: 3, title: 'Major & Borrowed',
        focus: 'Hear I–IV–V–I vs. Borrowed iv (I–IV–iv–I) vs. Pop (I–V–vi–IV) vs. Neo-Soul (ii7–V7–Imaj7).',
        ids: ['prog_major_basic', 'prog_borrowed_iv', 'prog_pop_axis', 'prog_251']
      },
      {
        id: 'p_step4', step: 4, title: 'All Progressions',
        focus: 'Identify any progression by bass movement & chord color.',
        ids: ['prog_trap_min', 'prog_phrygian', 'prog_dorian', 'prog_lydian', 'prog_andalusian', 'prog_borrowed_iv', 'prog_pop_axis', 'prog_251']
      }
    ],
    chords: [
      {
        id: 'c_step1', step: 1, title: 'Major vs. Minor',
        focus: '2 choices only — make Major vs. Minor 100% automatic.',
        ids: ['maj', 'min']
      },
      {
        id: 'c_step2', step: 2, title: 'Triads + Sus2/Dim',
        focus: 'Add Diminished (tense) and Sus2 (floating, no 3rd).',
        ids: ['maj', 'min', 'dim', 'sus2']
      },
      {
        id: 'c_step3', step: 3, title: 'Core 7th Chords',
        focus: 'Hear Maj7 (dreamy) vs. Min7 (smooth) vs. Dom7 (pulling tension).',
        ids: ['maj7', 'min7', 'dom7']
      },
      {
        id: 'c_step4', step: 4, title: 'All Chords + Min9',
        focus: 'Full chord quality recognition including rich Minor 9th voicings.',
        ids: ['maj', 'min', 'dim', 'sus2', 'maj7', 'min7', 'dom7', 'min9']
      }
    ]
  };

  window.AXIS_MUSIC_DATA = {
    CATEGORIES,
    PALETTES,
    GROOVES,
    DOJO_BANKS,
    DOJO_STEPS,
    DECK
  };
})();
