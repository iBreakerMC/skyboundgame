// Fully procedural sound: turboprop, propeller beat, wind, warning horns,
// checkpoint chimes, touchdown and mission stingers — all synthesised with the
// Web Audio API so the game needs no audio files.

import { clamp } from './math.js';

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.master = 0.8;
    this.engineVol = 0.85;
    this.started = false;
  }

  start() {
    if (this.started) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.started = true;
    const ctx = new AC();
    this.ctx = ctx;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.master;
    this.masterGain.connect(ctx.destination);

    // noise source buffer shared by wind, prop wash and impacts
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buf;

    /* ---------------- engine: two detuned saws through a lowpass */
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 900;
    this.engineFilter.Q.value = 3.5;
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.masterGain);

    this.oscA = ctx.createOscillator();
    this.oscA.type = 'sawtooth';
    this.oscA.frequency.value = 70;
    this.oscB = ctx.createOscillator();
    this.oscB.type = 'square';
    this.oscB.frequency.value = 104;
    const oscMix = ctx.createGain();
    oscMix.gain.value = 0.14;
    this.oscA.connect(oscMix);
    this.oscB.connect(oscMix);
    oscMix.connect(this.engineFilter);

    // propeller beat: an LFO chopping the engine gain
    this.lfo = ctx.createOscillator();
    this.lfo.type = 'sine';
    this.lfo.frequency.value = 26;
    this.lfoGain = ctx.createGain();
    this.lfoGain.gain.value = 0.35;
    this.lfo.connect(this.lfoGain);
    this.lfoGain.connect(this.engineGain.gain);

    this.oscA.start();
    this.oscB.start();
    this.lfo.start();

    /* ---------------- wind and airframe rush */
    this.wind = ctx.createBufferSource();
    this.wind.buffer = buf;
    this.wind.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 700;
    this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.wind.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    this.wind.start();

    /* ---------------- turbulent hiss, louder in weather */
    this.rain = ctx.createBufferSource();
    this.rain.buffer = buf;
    this.rain.loop = true;
    this.rainFilter = ctx.createBiquadFilter();
    this.rainFilter.type = 'highpass';
    this.rainFilter.frequency.value = 2600;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    this.rain.connect(this.rainFilter);
    this.rainFilter.connect(this.rainGain);
    this.rainGain.connect(this.masterGain);
    this.rain.start();

    this.ready = true;
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  setVolume(v) { this.master = v; if (this.masterGain) this.masterGain.gain.value = this.muted ? 0 : v; }
  setEngineVolume(v) { this.engineVol = v; }
  toggleMute() {
    this.muted = !this.muted;
    if (this.masterGain) this.masterGain.gain.value = this.muted ? 0 : this.master;
    return this.muted;
  }

  /** Continuous layers follow rpm, airspeed and weather. */
  update(state) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const rpm = clamp(state.rpm ?? 0, 0, 1);
    const speed = state.speedKmh ?? 0;
    const freq = 46 + rpm * 132;
    this.oscA.frequency.setTargetAtTime(freq, t, 0.08);
    this.oscB.frequency.setTargetAtTime(freq * 1.51, t, 0.08);
    this.engineFilter.frequency.setTargetAtTime(420 + rpm * 1500, t, 0.1);
    this.lfo.frequency.setTargetAtTime(14 + rpm * 34, t, 0.1);
    this.lfoGain.gain.setTargetAtTime(0.10 + rpm * 0.4, t, 0.12);
    const engTarget = state.playing ? (0.045 + rpm * 0.13) * this.engineVol : 0;
    this.engineGain.gain.setTargetAtTime(engTarget, t, 0.12);
    this.windGain.gain.setTargetAtTime(clamp(speed / 900, 0, 0.09) * this.engineVol, t, 0.15);
    this.windFilter.frequency.setTargetAtTime(420 + speed * 2.4, t, 0.2);
    this.rainGain.gain.setTargetAtTime((state.storm ?? 0) * 0.05 * this.engineVol, t, 0.3);
  }

  // -------------------------------------------------------------- one-shots
  blip(freq, dur, type = 'sine', gain = 0.16, slideTo = null) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.masterGain);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  chord(freqs, dur, gain = 0.10, type = 'sine') {
    freqs.forEach((f, i) => setTimeout(() => this.blip(f, dur, type, gain), i * 55));
  }

  noiseBurst(dur, freq, gain, type = 'lowpass') {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.masterGain);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  click() { this.blip(1200, 0.05, 'square', 0.05); }
  hover() { this.blip(760, 0.04, 'sine', 0.025); }
  checkpoint() { this.blip(880, 0.12, 'sine', 0.13); setTimeout(() => this.blip(1320, 0.16, 'sine', 0.11), 70); }
  warning() { this.blip(740, 0.12, 'square', 0.07); setTimeout(() => this.blip(620, 0.12, 'square', 0.06), 140); }
  stallHorn() { this.blip(420, 0.16, 'square', 0.05); }
  touchdown(quality) {
    this.noiseBurst(0.42, quality === 'crash' ? 1800 : 700, quality === 'crash' ? 0.4 : 0.22);
    this.blip(quality === 'crash' ? 70 : 96, 0.3, 'sine', quality === 'crash' ? 0.4 : 0.22, 42);
    if (quality !== 'crash') setTimeout(() => this.blip(1050, 0.18, 'sine', 0.09), 120);
  }
  success() { this.chord([523, 659, 784, 1046], 0.5, 0.11); }
  fail() { this.blip(360, 0.6, 'sawtooth', 0.12, 120); }
  medal() { this.chord([784, 988, 1318], 0.42, 0.09, 'triangle'); }
}
