/* ------------------------------------------
   AXIS OS // music-audio.js
   Studio-grade procedural Web Audio engine:
   - FM Warm Rhodes / Electric Piano
   - Detuned Analog Pad & Plucked Keys
   - Warm Harmonic Sub-Bass (audible on phone speakers)
   - Algorithmic Convolver Reverb + Master Bus Compressor
   - Velocity-sensitive Studio Drum Engine (Kick, Snare, Hat, Rim)
   ------------------------------------------ */

(function () {
  'use strict';

  class AxisMusicAudio {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.comp = null;
      this.reverb = null;
      this.reverbGain = null;
      this.dryGain = null;
      this.timbre = 'rhodes'; // 'rhodes' | 'pad' | 'pluck'

      this.grooveTimer = null;
      this.groovePlaying = false;
      this.grooveStep = 0;
      this.grooveId = 'trap_halftime';
      this.grooveBpm = 140;
      this.grooveSwing = 0;
    }

    ensure() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        this.ctx = new AC();

        // Master bus: Dry + Algorithmic Room Reverb -> Soft Compressor -> Out
        this.comp = this.ctx.createDynamicsCompressor();
        this.comp.threshold.setValueAtTime(-14, this.ctx.currentTime);
        this.comp.knee.setValueAtTime(18, this.ctx.currentTime);
        this.comp.ratio.setValueAtTime(4, this.ctx.currentTime);
        this.comp.attack.setValueAtTime(0.005, this.ctx.currentTime);
        this.comp.release.setValueAtTime(0.18, this.ctx.currentTime);

        this.master = this.ctx.createGain();
        this.master.gain.setValueAtTime(0.85, this.ctx.currentTime);

        this.dryGain = this.ctx.createGain();
        this.dryGain.gain.setValueAtTime(0.82, this.ctx.currentTime);

        this.reverb = this.ctx.createConvolver();
        this.reverb.buffer = this._buildImpulseResponse(1.65, 2.8);
        this.reverbGain = this.ctx.createGain();
        this.reverbGain.gain.setValueAtTime(0.28, this.ctx.currentTime);

        this.dryGain.connect(this.comp);
        this.reverb.connect(this.reverbGain);
        this.reverbGain.connect(this.comp);
        this.comp.connect(this.master);
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    _buildImpulseResponse(durationSec = 1.6, decay = 2.6) {
      const rate = this.ctx.sampleRate;
      const length = Math.floor(rate * durationSec);
      const impulse = this.ctx.createBuffer(2, length, rate);
      for (let ch = 0; ch < 2; ch++) {
        const data = impulse.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < length; i++) {
          const env = Math.pow(1 - i / length, decay);
          const white = Math.random() * 2 - 1;
          // Gentle one-pole lowpass so reverb sounds warm, never fizzy
          lp = lp * 0.72 + white * 0.28;
          data[i] = lp * env;
        }
      }
      return impulse;
    }

    setTimbre(t) {
      if (['rhodes', 'pad', 'pluck'].includes(t)) this.timbre = t;
    }

    midiToFreq(midi) {
      return 440 * Math.pow(2, (midi - 69) / 12);
    }

    // Main musical voice (Rhodes FM / Warm Pad / Pluck)
    playNote(midi, startOffset = 0, duration = 0.85, velocity = 0.72, overrideTimbre = null) {
      const ctx = this.ensure();
      if (!ctx) return;
      const now = ctx.currentTime + Math.max(0, startOffset);
      const freq = this.midiToFreq(midi);
      const mode = overrideTimbre || this.timbre;

      if (mode === 'pad') {
        this._playPadVoice(ctx, freq, now, duration, velocity);
      } else if (mode === 'pluck') {
        this._playPluckVoice(ctx, freq, now, duration, velocity);
      } else {
        this._playRhodesVoice(ctx, freq, now, duration, velocity);
      }
    }

    // Classic FM Electric Piano (Rhodes tine + warm bell body)
    _playRhodesVoice(ctx, freq, now, duration, velocity) {
      const carrier = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modGain = ctx.createGain();
      const subBody = ctx.createOscillator();
      const subGain = ctx.createGain();
      const env = ctx.createGain();
      const filter = ctx.createBiquadFilter();

      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(freq, now);

      // Tine FM modulator at 3x or 14x harmonic (warm bell attack that decays fast)
      mod.type = 'sine';
      mod.frequency.setValueAtTime(freq * 3, now);
      const fmDepth = freq * (0.9 + velocity * 0.9);
      modGain.gain.setValueAtTime(fmDepth, now);
      modGain.gain.exponentialRampToValueAtTime(Math.max(1, freq * 0.04), now + 0.16);

      // Subtle warm 2nd harmonic body
      subBody.type = 'triangle';
      subBody.frequency.setValueAtTime(freq, now);
      subGain.gain.setValueAtTime(0.14, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(Math.min(5200, freq * 7), now);
      filter.frequency.exponentialRampToValueAtTime(Math.max(550, freq * 2.2), now + duration);

      const peak = 0.22 * velocity;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.008);
      env.gain.exponentialRampToValueAtTime(peak * 0.48, now + 0.18);
      env.gain.exponentialRampToValueAtTime(0.0001, now + duration + 0.15);

      mod.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(filter);
      subBody.connect(subGain);
      subGain.connect(filter);
      filter.connect(env);
      env.connect(this.dryGain);
      env.connect(this.reverb);

      carrier.start(now);
      mod.start(now);
      subBody.start(now);
      const stopAt = now + duration + 0.2;
      carrier.stop(stopAt);
      mod.stop(stopAt);
      subBody.stop(stopAt);
    }

    // Lush Juno/Psych Analog Pad (detuned dual sawtooth through warm lowpass)
    _playPadVoice(ctx, freq, now, duration, velocity) {
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();

      oscA.type = 'sawtooth';
      oscB.type = 'sawtooth';
      oscA.frequency.setValueAtTime(freq * 0.996, now);
      oscB.frequency.setValueAtTime(freq * 1.004, now);

      filter.type = 'lowpass';
      filter.Q.setValueAtTime(1.4, now);
      filter.frequency.setValueAtTime(520, now);
      filter.frequency.linearRampToValueAtTime(1450, now + Math.min(0.28, duration * 0.4));
      filter.frequency.exponentialRampToValueAtTime(480, now + duration + 0.25);

      const peak = 0.13 * velocity;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.08);
      env.gain.setValueAtTime(peak * 0.85, now + Math.max(0.1, duration * 0.72));
      env.gain.exponentialRampToValueAtTime(0.0001, now + duration + 0.35);

      oscA.connect(filter);
      oscB.connect(filter);
      filter.connect(env);
      env.connect(this.dryGain);
      env.connect(this.reverb);

      oscA.start(now);
      oscB.start(now);
      const stopAt = now + duration + 0.4;
      oscA.stop(stopAt);
      oscB.stop(stopAt);
    }

    // Tight Guitar/Synth Pluck
    _playPluckVoice(ctx, freq, now, duration, velocity) {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);

      filter.type = 'lowpass';
      filter.Q.setValueAtTime(2.0, now);
      filter.frequency.setValueAtTime(Math.min(5500, freq * 8), now);
      filter.frequency.exponentialRampToValueAtTime(Math.max(320, freq * 1.4), now + 0.22);

      const peak = 0.2 * velocity;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0001, now + Math.min(duration, 0.55));

      osc.connect(filter);
      filter.connect(env);
      env.connect(this.dryGain);
      env.connect(this.reverb);

      osc.start(now);
      osc.stop(now + Math.min(duration, 0.55) + 0.05);
    }

    // Warm Sub-Bass (fundamental + 2nd harmonic so it's audible even on phone speakers!)
    playBass(midi, startOffset = 0, duration = 0.95, velocity = 0.72) {
      const ctx = this.ensure();
      if (!ctx) return;
      const now = ctx.currentTime + Math.max(0, startOffset);
      const freq = this.midiToFreq(midi);

      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const g2 = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();

      osc1.type = 'sine';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(freq, now);
      osc2.frequency.setValueAtTime(freq * 2, now);
      g2.gain.setValueAtTime(0.24, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(340, now);

      const peak = 0.28 * velocity;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.014);
      env.gain.exponentialRampToValueAtTime(peak * 0.65, now + duration * 0.6);
      env.gain.exponentialRampToValueAtTime(0.0001, now + duration + 0.08);

      osc1.connect(filter);
      osc2.connect(g2);
      g2.connect(filter);
      filter.connect(env);
      env.connect(this.dryGain);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + duration + 0.12);
      osc2.stop(now + duration + 0.12);
    }

    // Play a voiced chord with optional bass root + gentle strum humanization
    playChord(notes, startOffset = 0, duration = 1.05, withBass = true) {
      if (!Array.isArray(notes) || !notes.length) return;
      if (withBass) {
        const bassMidi = notes[0] >= 52 ? notes[0] - 12 : notes[0];
        this.playBass(bassMidi, startOffset, duration, 0.68);
      }
      const vel = Math.min(0.75, 1.85 / Math.max(2, notes.length));
      notes.forEach((m, idx) => {
        this.playNote(m, startOffset + idx * 0.022, duration, vel);
      });
    }

    playScale(root, semis) {
      this.playBass(root - 12, 0, semis.length * 0.25 + 0.4, 0.55);
      semis.forEach((s, idx) => {
        this.playNote(root + s, idx * 0.24, 0.42, 0.72);
      });
    }

    playInterval(root, semis) {
      this.playNote(root, 0, 0.52, 0.75);
      this.playNote(root + semis, 0.48, 0.58, 0.78);
      // Harmonic together after
      this.playNote(root, 1.14, 0.9, 0.62);
      this.playNote(root + semis, 1.14, 0.9, 0.62);
    }

    playProgression(chords, stepSec = 0.92) {
      chords.forEach((ch, idx) => {
        this.playChord(ch, idx * stepSec, stepSec * 0.95, true);
      });
    }

    // Functional Ear Training: establish key with I-IV-V-I (or i-iv-v-i), pause, then play target degree!
    playInKeyDegree(root, isMinor, targetSemis) {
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
        this.playChord(ch, idx * 0.52, 0.48, true);
      });
      // Pause briefly so ear settles on tonic, then play target degree
      this.playBass(root - 12, 2.38, 1.15, 0.55);
      this.playNote(root + targetSemis, 2.42, 1.1, 0.88, 'rhodes');
    }

    // Mode in REAL musical context: root bass drone + characteristic 2-chord vamp + mini melodic phrase
    playModeInContext(root, modeObj) {
      if (!modeObj) return;
      const chords = modeObj.vamp
        ? modeObj.vamp.map((iv) => iv.map((s) => root + s))
        : [[root, root + 3, root + 7]];

      // 2-chord modal vamp with bass
      chords.forEach((ch, idx) => {
        this.playChord(ch, idx * 0.95, 0.92, true);
      });
      // Short melodic phrase hitting the signature note
      const phrase = modeObj.phrase || modeObj.semis.slice(0, 5);
      phrase.forEach((s, idx) => {
        this.playNote(root + 12 + s, 0.25 + idx * 0.26, 0.38, 0.68, 'pluck');
      });
    }

    playSpec(spec) {
      if (!spec) return;
      if (spec.type === 'interval') this.playInterval(spec.root, spec.semis);
      else if (spec.type === 'chord') this.playChord(spec.notes, 0, 1.15, true);
      else if (spec.type === 'scale') this.playScale(spec.root, spec.semis);
      else if (spec.type === 'progression') this.playProgression(spec.chords, spec.stepSec || 0.92);
    }

    // Studio Drum Synth (layered punchy kick, crisp snare, velocity hats)
    playKick(time, accent = 1) {
      const ctx = this.ensure();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(160, time);
      osc.frequency.exponentialRampToValueAtTime(46, time + 0.085);
      osc.frequency.exponentialRampToValueAtTime(34, time + 0.22);

      gain.gain.setValueAtTime(0.55 * accent, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.24);

      osc.connect(gain);
      gain.connect(this.dryGain);
      osc.start(time);
      osc.stop(time + 0.26);

      // Subtle click transient so kick cuts through phone speakers
      const click = ctx.createOscillator();
      const cGain = ctx.createGain();
      click.type = 'triangle';
      click.frequency.setValueAtTime(900, time);
      click.frequency.exponentialRampToValueAtTime(120, time + 0.015);
      cGain.gain.setValueAtTime(0.18 * accent, time);
      cGain.gain.exponentialRampToValueAtTime(0.001, time + 0.02);
      click.connect(cGain);
      cGain.connect(this.dryGain);
      click.start(time);
      click.stop(time + 0.025);
    }

    playSnare(time, accent = 1) {
      const ctx = this.ensure();
      if (!ctx) return;
      const bufferSize = Math.floor(ctx.sampleRate * 0.14);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2200, time);
      hp.Q.setValueAtTime(0.7, time);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.28 * accent, time);
      nGain.gain.exponentialRampToValueAtTime(0.001, time + 0.13);

      noise.connect(hp);
      hp.connect(nGain);
      nGain.connect(this.dryGain);
      nGain.connect(this.reverb);
      noise.start(time);

      const body = ctx.createOscillator();
      const bGain = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(205, time);
      body.frequency.exponentialRampToValueAtTime(115, time + 0.055);
      bGain.gain.setValueAtTime(0.22 * accent, time);
      bGain.gain.exponentialRampToValueAtTime(0.001, time + 0.085);
      body.connect(bGain);
      bGain.connect(this.dryGain);
      body.start(time);
      body.stop(time + 0.09);
    }

    playHat(time, accent = 1) {
      const ctx = this.ensure();
      if (!ctx) return;
      const bufferSize = Math.floor(ctx.sampleRate * 0.045);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(7200, time);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.11 * accent, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.04);

      noise.connect(hp);
      hp.connect(gain);
      gain.connect(this.dryGain);
      noise.start(time);
    }

    stopGroove() {
      if (this.grooveTimer) {
        clearTimeout(this.grooveTimer);
        this.grooveTimer = null;
      }
      this.groovePlaying = false;
      this.grooveStep = 0;
    }

    startGroove(grooveObj, onStep = null) {
      this.stopGroove();
      const ctx = this.ensure();
      if (!ctx || !grooveObj) return;
      this.groovePlaying = true;
      this.grooveStep = 0;

      const tick = () => {
        if (!this.groovePlaying) return;
        const step = this.grooveStep;
        const now = ctx.currentTime + 0.02;
        const kVal = grooveObj.kick[step];
        const sVal = grooveObj.snare[step];
        const hVal = grooveObj.hat[step];
        if (kVal) this.playKick(now, kVal === 2 ? 0.55 : 1);
        if (sVal) this.playSnare(now, sVal === 2 ? 0.4 : 1);
        if (hVal) this.playHat(now, step % 4 === 0 ? 1 : 0.65);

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

  window.axisMusicAudio = new AxisMusicAudio();
})();
