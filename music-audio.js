/* ------------------------------------------
   AXIS OS // music-audio.js
   Real Multi-Sampled Studio Audio Engine:
   - Real Yamaha C5 Salamander Grand Piano (17 samples, <= +-1 semi shift)
   - Real MusyngKite Fender Rhodes Electric Piano (17 samples)
   - Real Acoustic Nylon Guitar (17 samples)
   - Real Fingered Electric Bass (9 samples)
   - Real Studio Drum Kits (Breakbeat Acoustic + Punchy Trap/Electronic)
   - Subtle Algorithmic Room Reverb + Master Soft Limiter
   ------------------------------------------ */

(function () {
  'use strict';

  const SAMPLE_BASE = '/audio/samples';

  const KEY_SAMPLES = [
    { file: 'C2.mp3',  midi: 36 },
    { file: 'Eb2.mp3', midi: 39 },
    { file: 'Gb2.mp3', midi: 42 },
    { file: 'A2.mp3',  midi: 45 },
    { file: 'C3.mp3',  midi: 48 },
    { file: 'Eb3.mp3', midi: 51 },
    { file: 'Gb3.mp3', midi: 54 },
    { file: 'A3.mp3',  midi: 57 },
    { file: 'C4.mp3',  midi: 60 },
    { file: 'Eb4.mp3', midi: 63 },
    { file: 'Gb4.mp3', midi: 66 },
    { file: 'A4.mp3',  midi: 69 },
    { file: 'C5.mp3',  midi: 72 },
    { file: 'Eb5.mp3', midi: 75 },
    { file: 'Gb5.mp3', midi: 78 },
    { file: 'A5.mp3',  midi: 81 },
    { file: 'C6.mp3',  midi: 84 }
  ];

  const BASS_SAMPLES = [
    { file: 'E1.mp3',  midi: 28 },
    { file: 'G1.mp3',  midi: 31 },
    { file: 'Bb1.mp3', midi: 34 },
    { file: 'Db2.mp3', midi: 37 },
    { file: 'E2.mp3',  midi: 40 },
    { file: 'G2.mp3',  midi: 43 },
    { file: 'Bb2.mp3', midi: 46 },
    { file: 'Db3.mp3', midi: 49 },
    { file: 'E3.mp3',  midi: 52 }
  ];

  const DRUM_FILES = {
    trap_kick:  'drums/trap_kick.mp3',
    trap_snare: 'drums/trap_snare.mp3',
    trap_hat:   'drums/trap_hat.mp3',
    boom_kick:  'drums/boom_kick.mp3',
    boom_snare: 'drums/boom_snare.mp3',
    boom_hat:   'drums/boom_hat.mp3',
    cr_hat:     'drums/cr_hat.mp3',
    rim:        'drums/rim.mp3'
  };

  class AxisStudioSampler {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.comp = null;
      this.dry = null;
      this.reverb = null;
      this.reverbSend = null;

      this.instrument = 'piano'; // 'piano' | 'rhodes' | 'guitar'
      this.buffers = {
        piano: new Map(),
        rhodes: new Map(),
        guitar: new Map(),
        bass: new Map(),
        drums: new Map()
      };
      this.loadPromises = new Map();
      this.activeNodes = new Set();

      this.grooveTimer = null;
      this.groovePlaying = false;
      this.grooveStep = 0;
      this.grooveId = 'trap_halftime';
      this.grooveBpm = 140;
      this.grooveSwing = 0;
      this.onStatusChange = null;
    }

    ensureContext() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        this.ctx = new AC();

        this.comp = this.ctx.createDynamicsCompressor();
        this.comp.threshold.setValueAtTime(-10, this.ctx.currentTime);
        this.comp.knee.setValueAtTime(16, this.ctx.currentTime);
        this.comp.ratio.setValueAtTime(3.2, this.ctx.currentTime);
        this.comp.attack.setValueAtTime(0.006, this.ctx.currentTime);
        this.comp.release.setValueAtTime(0.22, this.ctx.currentTime);

        this.master = this.ctx.createGain();
        this.master.gain.setValueAtTime(0.92, this.ctx.currentTime);

        this.dry = this.ctx.createGain();
        this.dry.gain.setValueAtTime(0.9, this.ctx.currentTime);

        this.reverb = this.ctx.createConvolver();
        this.reverb.buffer = this._buildNaturalRoomIR(1.35, 3.2);
        this.reverbSend = this.ctx.createGain();
        this.reverbSend.gain.setValueAtTime(0.16, this.ctx.currentTime);

        this.dry.connect(this.comp);
        this.reverb.connect(this.reverbSend);
        this.reverbSend.connect(this.comp);
        this.comp.connect(this.master);
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    _buildNaturalRoomIR(sec = 1.35, decay = 3.2) {
      const rate = this.ctx.sampleRate;
      const len = Math.floor(rate * sec);
      const buf = this.ctx.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const data = buf.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < len; i++) {
          const env = Math.pow(1 - i / len, decay);
          const n = Math.random() * 2 - 1;
          lp = lp * 0.78 + n * 0.22;
          data[i] = lp * env;
        }
      }
      return buf;
    }

    setTimbre(inst) {
      if (!['piano', 'rhodes', 'guitar'].includes(inst)) return;
      this.instrument = inst;
      this.preloadInstrument(inst);
      if (typeof this.onStatusChange === 'function') this.onStatusChange();
    }

    getStatusLabel() {
      const loaded = this.buffers[this.instrument]?.size || 0;
      const names = {
        piano: 'YAMAHA GRAND PIANO',
        rhodes: 'FENDER RHODES EP',
        guitar: 'ACOUSTIC NYLON GUITAR'
      };
      const name = names[this.instrument] || 'STUDIO SAMPLER';
      return loaded >= 8 ? `${name} • REAL SAMPLES` : `${name} • LOADING...`;
    }

    async _fetchDecode(url) {
      const ctx = this.ensureContext();
      if (!ctx) return null;
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        return await ctx.decodeAudioData(arr);
      } catch {
        return null;
      }
    }

    preloadInstrument(inst = this.instrument) {
      if (this.loadPromises.has(inst)) return this.loadPromises.get(inst);
      const ctx = this.ensureContext();
      if (!ctx) return Promise.resolve();

      const p = (async () => {
        const map = this.buffers[inst];
        const jobs = KEY_SAMPLES.map(async (s) => {
          if (map.has(s.midi)) return;
          const buf = await this._fetchDecode(`${SAMPLE_BASE}/${inst}/${s.file}`);
          if (buf) map.set(s.midi, buf);
        });
        await Promise.allSettled(jobs);
        if (typeof this.onStatusChange === 'function') this.onStatusChange();
      })();
      this.loadPromises.set(inst, p);
      return p;
    }

    preloadBass() {
      if (this.loadPromises.has('bass')) return this.loadPromises.get('bass');
      const p = (async () => {
        const map = this.buffers.bass;
        await Promise.allSettled(BASS_SAMPLES.map(async (s) => {
          if (map.has(s.midi)) return;
          const buf = await this._fetchDecode(`${SAMPLE_BASE}/bass/${s.file}`);
          if (buf) map.set(s.midi, buf);
        }));
      })();
      this.loadPromises.set('bass', p);
      return p;
    }

    preloadDrums() {
      if (this.loadPromises.has('drums')) return this.loadPromises.get('drums');
      const p = (async () => {
        const map = this.buffers.drums;
        await Promise.allSettled(Object.entries(DRUM_FILES).map(async ([key, rel]) => {
          if (map.has(key)) return;
          const buf = await this._fetchDecode(`${SAMPLE_BASE}/${rel}`);
          if (buf) map.set(key, buf);
        }));
      })();
      this.loadPromises.set('drums', p);
      return p;
    }

    async ensureReady(inst = this.instrument) {
      this.ensureContext();
      await Promise.all([
        this.preloadInstrument(inst),
        this.preloadBass()
      ]);
    }

    stopAllNotes() {
      const ctx = this.ctx;
      if (!ctx) return;
      const now = ctx.currentTime;
      this.activeNodes.forEach(({ src, gain }) => {
        try {
          gain.gain.cancelScheduledValues(now);
          gain.gain.setTargetAtTime(0.0001, now, 0.025);
          src.stop(now + 0.1);
        } catch {}
      });
      this.activeNodes.clear();
    }

    _findNearestSample(map, targetMidi) {
      let bestMidi = null;
      let bestDist = Infinity;
      for (const midi of map.keys()) {
        const d = Math.abs(midi - targetMidi);
        if (d < bestDist) {
          bestDist = d;
          bestMidi = midi;
        }
      }
      if (bestMidi === null) return null;
      return { midi: bestMidi, buffer: map.get(bestMidi) };
    }

    _playSampled(bankName, midi, startOffset = 0, duration = 1.4, velocity = 0.8, sendReverb = true) {
      const ctx = this.ensureContext();
      if (!ctx) return false;
      const map = this.buffers[bankName];
      const hit = map ? this._findNearestSample(map, midi) : null;
      if (!hit) return false;

      const now = ctx.currentTime + Math.max(0, startOffset);
      const src = ctx.createBufferSource();
      src.buffer = hit.buffer;
      src.playbackRate.setValueAtTime(Math.pow(2, (midi - hit.midi) / 12), now);

      const gain = ctx.createGain();
      const peak = Math.max(0.05, Math.min(1.0, velocity));
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.006);

      // Natural damper release instead of abrupt cutoff
      const releaseStart = now + Math.max(0.15, duration);
      gain.gain.setValueAtTime(peak, releaseStart);
      gain.gain.exponentialRampToValueAtTime(0.0001, releaseStart + 0.38);

      src.connect(gain);
      gain.connect(this.dry);
      if (sendReverb) gain.connect(this.reverb);

      const entry = { src, gain };
      this.activeNodes.add(entry);
      src.onended = () => this.activeNodes.delete(entry);

      src.start(now);
      src.stop(releaseStart + 0.42);
      return true;
    }

    // Minimal clean fallback ONLY if sample hasn't decoded yet
    _playFallbackTone(midi, startOffset = 0, duration = 0.8, velocity = 0.45) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime + Math.max(0, startOffset);
      const freq = 440 * Math.pow(2, (midi - 69) / 12);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.18 * velocity, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(this.dry);
      osc.start(now);
      osc.stop(now + duration + 0.04);
    }

    async playNote(midi, startOffset = 0, duration = 1.25, velocity = 0.8, overrideInst = null) {
      const inst = overrideInst || this.instrument;
      await this.ensureReady(inst);
      const ok = this._playSampled(inst, midi, startOffset, duration, velocity, true);
      if (!ok) this._playFallbackTone(midi, startOffset, duration, velocity);
    }

    playBassNow(midi, startOffset = 0, duration = 1.1, velocity = 0.72) {
      const ok = this._playSampled('bass', midi, startOffset, duration, velocity, false);
      if (!ok) this._playSampled(this.instrument, midi, startOffset, duration, velocity * 0.75, false);
    }

    // Play chord with human roll + real electric bass root
    async playChord(notes, startOffset = 0, duration = 1.35, withBass = true, stopPrev = false) {
      await this.ensureReady(this.instrument);
      if (stopPrev) this.stopAllNotes();
      if (!Array.isArray(notes) || !notes.length) return;

      if (withBass) {
        let bassMidi = notes[0];
        while (bassMidi > 47) bassMidi -= 12;
        if (bassMidi < 28) bassMidi += 12;
        this.playBassNow(bassMidi, startOffset, duration, 0.65);
      }

      const baseVel = this.instrument === 'piano' ? 0.68 : 0.62;
      notes.forEach((m, idx) => {
        const humanRoll = idx * 0.018;
        const voiceVel = baseVel * (idx === notes.length - 1 ? 1.06 : 0.92);
        const ok = this._playSampled(this.instrument, m, startOffset + humanRoll, duration, voiceVel, true);
        if (!ok) this._playFallbackTone(m, startOffset + humanRoll, duration, 0.35);
      });
    }

    async playScale(root, semis) {
      await this.ensureReady(this.instrument);
      this.stopAllNotes();
      let bassMidi = root - 12;
      if (bassMidi < 28) bassMidi += 12;
      this.playBassNow(bassMidi, 0, semis.length * 0.28 + 0.6, 0.58);
      semis.forEach((s, idx) => {
        const vel = idx === 0 || idx === semis.length - 1 ? 0.82 : 0.72;
        this._playSampled(this.instrument, root + s, idx * 0.27, 0.65, vel, true);
      });
    }

    async playInterval(root, semis) {
      await this.ensureReady(this.instrument);
      this.stopAllNotes();
      this._playSampled(this.instrument, root, 0, 0.75, 0.78, true);
      this._playSampled(this.instrument, root + semis, 0.56, 0.85, 0.82, true);
      this._playSampled(this.instrument, root, 1.32, 1.25, 0.68, true);
      this._playSampled(this.instrument, root + semis, 1.34, 1.25, 0.72, true);
    }

    async playProgression(chords, stepSec = 1.05) {
      await this.ensureReady(this.instrument);
      this.stopAllNotes();
      chords.forEach((ch, idx) => {
        this.playChord(ch, idx * stepSec, stepSec * 0.96, true, false);
      });
    }

    // Functional Ear Training: real Grand Piano cadence -> pause -> target degree
    async playInKeyDegree(root, isMinor, targetSemis) {
      await this.ensureReady(this.instrument);
      this.stopAllNotes();
      const chords = isMinor
        ? [
            [root, root + 3, root + 7],
            [root + 5, root + 8, root + 12],
            [root + 7, root + 11, root + 14],
            [root, root + 3, root + 7]
          ]
        : [
            [root, root + 4, root + 7],
            [root + 5, root + 9, root + 12],
            [root + 7, root + 11, root + 14],
            [root, root + 4, root + 7]
          ];

      chords.forEach((ch, idx) => {
        this.playChord(ch, idx * 0.58, 0.56, true, false);
      });

      // Quiet root bass anchor + crystal-clear target note on real piano
      let bassMidi = root - 12;
      if (bassMidi < 28) bassMidi += 12;
      this.playBassNow(bassMidi, 2.65, 1.45, 0.52);
      this._playSampled(this.instrument, root + targetSemis, 2.7, 1.5, 0.9, true);
    }

    async playDegreeNoteOnly(root, targetSemis) {
      await this.ensureReady(this.instrument);
      this.stopAllNotes();
      let bassMidi = root - 12;
      if (bassMidi < 28) bassMidi += 12;
      this.playBassNow(bassMidi, 0, 1.35, 0.55);
      this._playSampled(this.instrument, root + targetSemis, 0.04, 1.4, 0.9, true);
    }

    // Mode in REAL musical context: real bass + real piano/Rhodes 2-chord vamp + expressive melody phrase
    async playModeInContext(root, modeObj) {
      await this.ensureReady(this.instrument);
      this.stopAllNotes();
      if (!modeObj) return;
      const chords = modeObj.vamp
        ? modeObj.vamp.map((iv) => iv.map((s) => root + s))
        : [[root, root + 3, root + 7]];

      // 3-bar slow natural modal vamp
      chords.forEach((ch, idx) => {
        this.playChord(ch, idx * 1.15, 1.12, true, false);
      });

      // Expressive top melody highlighting the signature note
      const phrase = modeObj.phrase || modeObj.semis.slice(0, 6);
      phrase.forEach((s, idx) => {
        const t = 0.28 + idx * 0.34;
        const dur = idx === phrase.length - 1 ? 1.1 : 0.48;
        this._playSampled(this.instrument, root + 12 + s, t, dur, 0.72, true);
      });
    }

    // Parallel Difference Contrast: plays Root + Note A, pause, Root + Note B (e.g. b6 vs nat 6)
    async playParallelDifference(root, semiA, semiB) {
      await this.ensureReady(this.instrument);
      this.stopAllNotes();
      let bassMidi = root - 12;
      if (bassMidi < 28) bassMidi += 12;
      // First sound
      this.playBassNow(bassMidi, 0, 1.05, 0.62);
      this._playSampled(this.instrument, root, 0.02, 0.95, 0.62, true);
      this._playSampled(this.instrument, root + semiA, 0.26, 0.95, 0.86, true);
      // Second sound (contrast)
      this.playBassNow(bassMidi, 1.35, 1.15, 0.62);
      this._playSampled(this.instrument, root, 1.37, 1.05, 0.62, true);
      this._playSampled(this.instrument, root + semiB, 1.61, 1.15, 0.88, true);
    }

    async playSpec(spec) {
      if (!spec) return;
      if (spec.type === 'interval') await this.playInterval(spec.root, spec.semis);
      else if (spec.type === 'chord') await this.playChord(spec.notes, 0, 1.45, true, true);
      else if (spec.type === 'scale') await this.playScale(spec.root, spec.semis);
      else if (spec.type === 'progression') await this.playProgression(spec.chords, spec.stepSec || 1.02);
    }

    // Real Sampled Drum Playback
    _playDrumSample(key, time, gainLevel = 0.8) {
      const ctx = this.ctx;
      const buf = this.buffers.drums.get(key);
      if (!ctx || !buf) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(gainLevel, time);
      src.connect(gain);
      gain.connect(this.dry);
      src.start(time);
    }

    stopGroove() {
      if (this.grooveTimer) {
        clearTimeout(this.grooveTimer);
        this.grooveTimer = null;
      }
      this.groovePlaying = false;
      this.grooveStep = 0;
    }

    async startGroove(grooveObj, onStep = null) {
      this.stopGroove();
      const ctx = this.ensureContext();
      if (!ctx || !grooveObj) return;
      await this.preloadDrums();
      this.groovePlaying = true;
      this.grooveStep = 0;

      const kit = grooveObj.kit || 'trap'; // 'trap' | 'boom' | 'afro'

      const tick = () => {
        if (!this.groovePlaying) return;
        const step = this.grooveStep;
        const now = ctx.currentTime + 0.025;
        const kVal = grooveObj.kick[step];
        const sVal = grooveObj.snare[step];
        const hVal = grooveObj.hat[step];

        if (kVal) {
          const kSample = kit === 'boom' ? 'boom_kick' : 'trap_kick';
          this._playDrumSample(kSample, now, kVal === 2 ? 0.45 : 0.92);
        }
        if (sVal) {
          const sSample = kit === 'afro' ? 'rim' : kit === 'boom' ? 'boom_snare' : 'trap_snare';
          this._playDrumSample(sSample, now, sVal === 2 ? 0.3 : 0.85);
        }
        if (hVal) {
          const hSample = kit === 'boom' ? 'boom_hat' : kit === 'afro' ? 'cr_hat' : 'trap_hat';
          this._playDrumSample(hSample, now, step % 4 === 0 ? 0.58 : 0.36);
        }

        if (typeof onStep === 'function') onStep(step);

        const base16thMs = (60000 / this.grooveBpm) / 4;
        const isOdd = step % 2 === 1;
        const swingOffset = base16thMs * this.grooveSwing;
        const delayMs = isOdd ? Math.max(40, base16thMs - swingOffset) : base16thMs + swingOffset;

        this.grooveStep = (step + 1) % 16;
        this.grooveTimer = setTimeout(tick, delayMs);
      };
      tick();
    }
  }

  window.axisMusicAudio = new AxisStudioSampler();
})();
