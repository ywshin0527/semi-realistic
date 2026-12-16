// WebAudio 합성 사운드 (에셋 파일 없음)
export class Audio {
  constructor() {
    this.ctx = null;
    this.volume = 0.6;
    this.listener = { x: 0, y: 0, z: 0, yaw: 0 };
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp); comp.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; }

  // 거리 감쇠 + 스테레오 팬
  spatial(pos) {
    if (!pos) return { gain: 1, pan: 0 };
    const dx = pos.x - this.listener.x, dz = pos.z - this.listener.z, dy = pos.y - this.listener.y;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const gain = 1 / (1 + dist * 0.08);
    const ang = Math.atan2(dx, -dz) + this.listener.yaw;
    return { gain, pan: Math.max(-1, Math.min(1, Math.sin(ang) * Math.min(1, dist / 4))) };
  }

  out(pos, vol) {
    const { gain, pan } = this.spatial(pos);
    const g = this.ctx.createGain();
    g.gain.value = vol * gain;
    if (this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner(); p.pan.value = pan;
      g.connect(p); p.connect(this.master);
    } else g.connect(this.master);
    return g;
  }

  noise(dest, dur, freq, q = 1, type = 'lowpass', attack = 0.002, sweepTo = null) {
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(1, t + attack); env.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(env); env.connect(dest);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
  }

  tone(dest, dur, f0, f1, type = 'sine', vol = 1) {
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const env = this.ctx.createGain(); env.gain.setValueAtTime(vol, t); env.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(env); env.connect(dest); o.start(t); o.stop(t + dur + 0.05);
  }

  play(name, pos = null, vol = 1) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const o = this.out(pos, vol);
    switch (name) {
      case 'rifle': this.noise(o, 0.12, 2500, 0.8); this.tone(o, 0.08, 180, 60, 'square', 0.25); break;
      case 'smg': this.noise(o, 0.08, 3200, 0.7); this.tone(o, 0.05, 240, 90, 'square', 0.18); break;
      case 'shotgun': this.noise(o, 0.35, 1400, 0.6); this.tone(o, 0.2, 110, 40, 'sawtooth', 0.5); break;
      case 'sniper': this.noise(o, 0.6, 1800, 0.5, 'lowpass', 0.001, 300); this.tone(o, 0.35, 140, 35, 'sawtooth', 0.6); break;
      case 'rocket': this.noise(o, 0.5, 900, 1.2, 'bandpass', 0.01, 200); this.tone(o, 0.3, 300, 80, 'triangle', 0.3); break;
      case 'explosion': this.noise(o, 1.2, 600, 0.6, 'lowpass', 0.003, 60); this.tone(o, 0.8, 90, 25, 'sine', 1); break;
      case 'hit': this.tone(o, 0.06, 1800, 1400, 'square', 0.15); break;
      case 'headshot': this.tone(o, 0.12, 2400, 2000, 'square', 0.2); this.tone(o, 0.12, 3200, 2600, 'sine', 0.2); break;
      case 'kill': this.tone(o, 0.25, 900, 1800, 'triangle', 0.35); break;
      case 'hurt': this.noise(o, 0.15, 400, 1); this.tone(o, 0.12, 200, 120, 'sine', 0.5); break;
      case 'reload': this.noise(o, 0.05, 4000, 4, 'bandpass'); setTimeout(() => this.ctx && this.noise(this.out(pos, vol), 0.06, 3000, 5, 'bandpass'), 260); break;
      case 'empty': this.tone(o, 0.04, 1200, 900, 'square', 0.15); break;
      case 'jump': this.noise(o, 0.12, 500, 1); break;
      case 'pad': this.tone(o, 0.4, 300, 1200, 'sine', 0.5); break;
      case 'dash': this.noise(o, 0.3, 2000, 1, 'bandpass', 0.02, 500); break;
      case 'heal': this.tone(o, 0.35, 600, 1200, 'sine', 0.35); this.tone(o, 0.35, 900, 1800, 'sine', 0.2); break;
      case 'build': this.noise(o, 0.3, 300, 2, 'bandpass'); this.tone(o, 0.2, 120, 200, 'square', 0.3); break;
      case 'ult': this.tone(o, 0.6, 200, 800, 'sawtooth', 0.35); this.tone(o, 0.6, 300, 1200, 'sine', 0.3); break;
      case 'ability': this.tone(o, 0.18, 500, 900, 'triangle', 0.3); break;
      case 'step': this.noise(o, 0.06, 350, 1); break;
      case 'carbine': this.noise(o, 0.07, 1600, 1.2, 'bandpass'); this.tone(o, 0.04, 160, 80, 'triangle', 0.12); break;
      case 'dmr': this.noise(o, 0.16, 1200, 1.1, 'bandpass', 0.002, 300); this.tone(o, 0.12, 130, 50, 'triangle', 0.3); break;
      case 'lmg': this.noise(o, 0.11, 2000, 0.7); this.tone(o, 0.07, 150, 55, 'square', 0.28); break;
      case 'rail': this.tone(o, 0.45, 2400, 180, 'sawtooth', 0.35); this.noise(o, 0.3, 5000, 0.8, 'highpass'); this.tone(o, 0.5, 90, 40, 'sine', 0.6); break;
      case 'crossbow': this.tone(o, 0.12, 320, 140, 'triangle', 0.45); this.noise(o, 0.08, 2500, 2, 'bandpass'); break;
      case 'smoke': this.noise(o, 1.2, 1800, 0.6, 'bandpass', 0.02, 800); break;
      case 'flashbang': this.noise(o, 0.5, 3000, 0.6, 'highpass', 0.002, 2000); this.tone(o, 1.2, 4200, 4000, 'sine', 0.15); break;
      case 'gravity': this.tone(o, 0.7, 900, 60, 'sine', 0.7); this.noise(o, 0.5, 300, 1, 'lowpass', 0.01, 80); break;
      case 'laser': this.tone(o, 3.5, 120, 160, 'sawtooth', 0.35); this.tone(o, 3.5, 880, 940, 'sine', 0.12); break;
      case 'pulse': this.tone(o, 0.6, 1400, 400, 'sine', 0.3); this.tone(o, 0.6, 700, 200, 'sine', 0.2); break;
      case 'blink': this.tone(o, 0.15, 2000, 300, 'sine', 0.3); this.noise(o, 0.12, 4000, 1, 'highpass'); break;
      case 'shield': this.tone(o, 0.4, 300, 900, 'triangle', 0.3); break;
      case 'grapple': this.noise(o, 0.35, 1500, 2, 'bandpass', 0.01, 3000); this.tone(o, 0.1, 600, 400, 'square', 0.15); break;
      case 'roar': this.noise(o, 0.6, 250, 1.5, 'lowpass', 0.05, 120); this.tone(o, 0.5, 110, 70, 'sawtooth', 0.4); break;
      case 'stealth': this.tone(o, 0.5, 1200, 300, 'sine', 0.3); break;
      case 'shock': this.noise(o, 0.5, 200, 1, 'lowpass', 0.005, 60); this.tone(o, 0.4, 80, 30, 'sine', 0.8); break;
      case 'pickup': this.tone(o, 0.15, 700, 1100, 'sine', 0.4); setTimeout(() => this.ctx && this.tone(this.out(pos, vol), 0.2, 1100, 1600, 'sine', 0.4), 100); break;
    }
  }
}
