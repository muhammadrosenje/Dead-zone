import { WeaponId } from './types';

const MAX_ACTIVE_SFX_VOICES = 14;

/**
 * Procedural Web Audio synthesizer for gunshots, zombie audio, UI cues,
 * and tense dark ambient background music. Auto-disconnects finished nodes
 * and caps simultaneous voices so audio memory never grows over long sessions.
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private musicNodes: AudioNode[] = [];
  private musicInterval: number | null = null;
  private activeVoices = 0;
  private sfxVolume = 0.7;
  private musicVolume = 0.35;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVolume;
      this.sfxGain.connect(this.ctx.destination);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicVolume * 0.25;
      this.musicGain.connect(this.ctx.destination);

      // Shared white noise buffer for gunshots & zombie breaths
      const sampleRate = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, sampleRate * 1.0, sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private trackVoice(
    source: AudioScheduledSourceNode,
    nodesToDisconnect: AudioNode[],
    countTowardCap = true,
  ) {
    if (countTowardCap) this.activeVoices++;
    source.onended = () => {
      source.onended = null;
      if (countTowardCap) {
        this.activeVoices = Math.max(0, this.activeVoices - 1);
      }
      for (const n of nodesToDisconnect) {
        try {
          n.disconnect();
        } catch {
          // Ignore already disconnected node
        }
      }
    };
  }

  public unlock() {
    this.ensureContext();
  }

  public setVolumes(sfx: number, music: number) {
    this.sfxVolume = Math.max(0, Math.min(1, sfx));
    this.musicVolume = Math.max(0, Math.min(1, music));
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.03);
    }
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(this.musicVolume * 0.25, this.ctx.currentTime, 0.05);
    }
  }

  public startMusic() {
    const ctx = this.ensureContext();
    if (!ctx || !this.musicGain || this.musicInterval !== null) return;

    // Low atmospheric drone
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.value = 55; // A1
    osc2.frequency.value = 82.41; // E2
    filter.type = 'lowpass';
    filter.frequency.value = 180;

    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.22;

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(droneGain);
    droneGain.connect(this.musicGain);
    osc1.start();
    osc2.start();
    this.musicNodes.push(osc1, osc2, filter, droneGain);

    // Subtle dark rhythmic pulse
    const notes = [55, 55, 65.41, 49, 55, 73.42, 61.74, 55];
    let step = 0;
    this.musicInterval = window.setInterval(() => {
      if (!this.ctx || !this.musicGain || this.musicVolume <= 0.01) return;
      if (this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const pulseOsc = this.ctx.createOscillator();
      const pulseGain = this.ctx.createGain();
      pulseOsc.type = 'sine';
      pulseOsc.frequency.setValueAtTime(notes[step % notes.length] * 2, now);
      pulseGain.gain.setValueAtTime(0.001, now);
      pulseGain.gain.exponentialRampToValueAtTime(0.14, now + 0.05);
      pulseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
      pulseOsc.connect(pulseGain);
      pulseGain.connect(this.musicGain);
      this.trackVoice(pulseOsc, [pulseOsc, pulseGain], false);
      pulseOsc.start(now);
      pulseOsc.stop(now + 0.7);
      step++;
    }, 850);
  }

  public stopMusic() {
    if (this.musicInterval !== null) {
      clearInterval(this.musicInterval);
      this.musicInterval = null;
    }
    for (const node of this.musicNodes) {
      try {
        if ('stop' in node && typeof (node as OscillatorNode).stop === 'function') {
          (node as OscillatorNode).stop();
        }
        node.disconnect();
      } catch {
        // Ignore already stopped
      }
    }
    this.musicNodes = [];
  }

  public playShoot(weapon: WeaponId, distanceAtten = 1) {
    if (this.activeVoices >= MAX_ACTIVE_SFX_VOICES) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || !this.noiseBuffer || this.sfxVolume <= 0.01) return;
    const now = ctx.currentTime;
    const vol = Math.max(0.05, Math.min(1, distanceAtten));

    const crack = ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const crackFilter = ctx.createBiquadFilter();
    const crackGain = ctx.createGain();

    const thumpOsc = ctx.createOscillator();
    const thumpGain = ctx.createGain();

    const tail = ctx.createBufferSource();
    tail.buffer = this.noiseBuffer;
    const tailFilter = ctx.createBiquadFilter();
    const tailGain = ctx.createGain();

    if (weapon === 'pistol') {
      crackFilter.type = 'bandpass';
      crackFilter.frequency.setValueAtTime(1950, now);
      crackFilter.Q.value = 0.9;
      crackGain.gain.setValueAtTime(0.68 * vol, now);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

      thumpOsc.type = 'triangle';
      thumpOsc.frequency.setValueAtTime(240, now);
      thumpOsc.frequency.exponentialRampToValueAtTime(48, now + 0.085);
      thumpGain.gain.setValueAtTime(0.55 * vol, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

      tailFilter.type = 'lowpass';
      tailFilter.frequency.setValueAtTime(850, now + 0.02);
      tailGain.gain.setValueAtTime(0.18 * vol, now + 0.02);
      tailGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    } else if (weapon === 'shotgun') {
      crackFilter.type = 'bandpass';
      crackFilter.frequency.setValueAtTime(1250, now);
      crackFilter.Q.value = 0.65;
      crackGain.gain.setValueAtTime(0.95 * vol, now);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

      thumpOsc.type = 'sawtooth';
      thumpOsc.frequency.setValueAtTime(155, now);
      thumpOsc.frequency.exponentialRampToValueAtTime(32, now + 0.2);
      thumpGain.gain.setValueAtTime(0.75 * vol, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

      tailFilter.type = 'lowpass';
      tailFilter.frequency.setValueAtTime(680, now + 0.03);
      tailGain.gain.setValueAtTime(0.32 * vol, now + 0.03);
      tailGain.gain.exponentialRampToValueAtTime(0.001, now + 0.52);

      if (vol > 0.6) {
        const rack = ctx.createOscillator();
        const rGain = ctx.createGain();
        rack.type = 'square';
        rack.frequency.setValueAtTime(520, now + 0.28);
        rack.frequency.exponentialRampToValueAtTime(310, now + 0.33);
        rGain.gain.setValueAtTime(0.11, now + 0.28);
        rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        rack.connect(rGain);
        rGain.connect(this.sfxGain);
        this.trackVoice(rack, [rack, rGain], false);
        rack.start(now + 0.28);
        rack.stop(now + 0.36);
      }
    } else {
      crackFilter.type = 'highpass';
      crackFilter.frequency.setValueAtTime(980, now);
      crackGain.gain.setValueAtTime(0.65 * vol, now);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

      thumpOsc.type = 'sawtooth';
      thumpOsc.frequency.setValueAtTime(280, now);
      thumpOsc.frequency.exponentialRampToValueAtTime(56, now + 0.075);
      thumpGain.gain.setValueAtTime(0.45 * vol, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

      tailFilter.type = 'lowpass';
      tailFilter.frequency.setValueAtTime(1050, now + 0.015);
      tailGain.gain.setValueAtTime(0.22 * vol, now + 0.015);
      tailGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    }

    crack.connect(crackFilter);
    crackFilter.connect(crackGain);
    crackGain.connect(this.sfxGain);

    thumpOsc.connect(thumpGain);
    thumpGain.connect(this.sfxGain);

    tail.connect(tailFilter);
    tailFilter.connect(tailGain);
    tailGain.connect(this.sfxGain);

    this.trackVoice(crack, [crack, crackFilter, crackGain], true);
    this.trackVoice(thumpOsc, [thumpOsc, thumpGain], false);
    this.trackVoice(tail, [tail, tailFilter, tailGain], false);

    crack.start(now);
    crack.stop(now + 0.28);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.24);
    tail.start(now + 0.015);
    tail.stop(now + 0.55);
  }

  public playEmptyClick() {
    if (this.activeVoices >= MAX_ACTIVE_SFX_VOICES) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(920, now);
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
    osc.connect(g);
    g.connect(this.sfxGain);
    this.trackVoice(osc, [osc, g], true);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  public playReload() {
    if (this.activeVoices >= MAX_ACTIVE_SFX_VOICES) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [0, 0.28].forEach((offset, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 0 ? 480 : 660, now + offset);
      osc.frequency.exponentialRampToValueAtTime(220, now + offset + 0.05);
      g.gain.setValueAtTime(0.22, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.06);
      osc.connect(g);
      g.connect(this.sfxGain!);
      this.trackVoice(osc, [osc, g], idx === 0);
      osc.start(now + offset);
      osc.stop(now + offset + 0.07);
    });
  }

  public playHitMarker() {
    if (this.activeVoices >= MAX_ACTIVE_SFX_VOICES) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1450, now);
    osc.frequency.exponentialRampToValueAtTime(720, now + 0.045);
    g.gain.setValueAtTime(0.2, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(this.sfxGain);
    this.trackVoice(osc, [osc, g], true);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public playZombieGroan(pitch = 1) {
    if (this.activeVoices >= MAX_ACTIVE_SFX_VOICES) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(92 * pitch, now);
    osc.frequency.linearRampToValueAtTime(68 * pitch, now + 0.42);
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    osc.connect(filter);
    filter.connect(g);
    g.connect(this.sfxGain);
    this.trackVoice(osc, [osc, filter, g], true);
    osc.start(now);
    osc.stop(now + 0.46);
  }

  public playPlayerHurt() {
    if (this.activeVoices >= MAX_ACTIVE_SFX_VOICES) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(150, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.18);
    g.gain.setValueAtTime(0.35, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(g);
    g.connect(this.sfxGain);
    this.trackVoice(osc, [osc, g], true);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  public playPickup() {
    if (this.activeVoices >= MAX_ACTIVE_SFX_VOICES) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [587.33, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.06);
      g.gain.setValueAtTime(0.18, now + i * 0.06);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.06 + 0.14);
      osc.connect(g);
      g.connect(this.sfxGain!);
      this.trackVoice(osc, [osc, g], i === 0);
      osc.start(now + i * 0.06);
      osc.stop(now + i * 0.06 + 0.15);
    });
  }

  public playWaveHorn() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.linearRampToValueAtTime(146.83, now + 0.5);
    osc.frequency.linearRampToValueAtTime(110, now + 1.0);
    filter.type = 'lowpass';
    filter.frequency.value = 440;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.15);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
    osc.connect(filter);
    filter.connect(g);
    g.connect(this.sfxGain);
    this.trackVoice(osc, [osc, filter, g], false);
    osc.start(now);
    osc.stop(now + 1.15);
  }

  public playMissionComplete() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.07);
      g.gain.setValueAtTime(0.16, now + i * 0.07);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.07 + 0.28);
      osc.connect(g);
      g.connect(this.sfxGain!);
      this.trackVoice(osc, [osc, g], false);
      osc.start(now + i * 0.07);
      osc.stop(now + i * 0.07 + 0.3);
    });
  }

  public dispose() {
    this.stopMusic();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.sfxGain = null;
      this.musicGain = null;
      this.noiseBuffer = null;
      this.activeVoices = 0;
    }
  }
}

export const soundEngine = new SoundEngine();
