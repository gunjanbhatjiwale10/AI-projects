/**
 * Tetris Arcade - Procedural Web Audio Synthesizer & 8-Bit Chiptune Player
 * Zero external audio files required - works 100% offline and hermetically.
 */

class SoundEngine {
  private ctx: AudioContext | null = null;
  private soundVolume = 0.5;
  private musicVolume = 0.35;
  private soundEnabled = true;
  private musicEnabled = true;

  // Background music state
  private musicPlaying = false;
  private musicTimer: number | null = null;
  private musicStep = 0;
  private musicGainNode: GainNode | null = null;

  // Korobeiniki Melody (Note frequency in Hz, duration in 16th notes)
  // E4, B3, C4, D4, C4, B3, A3, A3, C4, E4, D4, C4, B3, C4, D4, E4, C4, A3, A3
  private melodyNotes: [number, number][] = [
    [659.25, 4], // E5
    [493.88, 2], // B4
    [523.25, 2], // C5
    [587.33, 4], // D5
    [523.25, 2], // C5
    [493.88, 2], // B4
    [440.00, 4], // A4
    [440.00, 2], // A4
    [523.25, 2], // C5
    [659.25, 4], // E5
    [587.33, 2], // D5
    [523.25, 2], // C5
    [493.88, 6], // B4
    [523.25, 2], // C5
    [587.33, 4], // D5
    [659.25, 4], // E5
    [523.25, 4], // C5
    [440.00, 4], // A4
    [440.00, 4], // A4
    [0, 2],      // rest

    [587.33, 6], // D5
    [698.46, 2], // F5
    [880.00, 4], // A5
    [783.99, 2], // G5
    [698.46, 2], // F5
    [659.25, 6], // E5
    [523.25, 2], // C5
    [659.25, 4], // E5
    [587.33, 2], // D5
    [523.25, 2], // C5
    [493.88, 4], // B4
    [493.88, 2], // B4
    [523.25, 2], // C5
    [587.33, 4], // D5
    [659.25, 4], // E5
    [523.25, 4], // C5
    [440.00, 4], // A4
    [440.00, 4], // A4
    [0, 4],      // rest
  ];

  // Bass accompaniment (Root notes)
  private bassNotes: [number, number][] = [
    [164.81, 4], // E3
    [246.94, 4], // B3
    [164.81, 4], // E3
    [246.94, 4], // B3
    [220.00, 4], // A3
    [164.81, 4], // E3
    [220.00, 4], // A3
    [164.81, 4], // E3
    [246.94, 4], // B3
    [164.81, 4], // E3
    [246.94, 4], // B3
    [164.81, 4], // E3
    [220.00, 4], // A3
    [164.81, 4], // E3
    [220.00, 8], // A3

    [146.83, 4], // D3
    [220.00, 4], // A3
    [146.83, 4], // D3
    [220.00, 4], // A3
    [164.81, 4], // E3
    [246.94, 4], // B3
    [164.81, 4], // E3
    [246.94, 4], // B3
    [246.94, 4], // B3
    [164.81, 4], // E3
    [246.94, 4], // B3
    [164.81, 4], // E3
    [220.00, 4], // A3
    [164.81, 4], // E3
    [220.00, 8], // A3
  ];

  private getContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public init() {
    this.getContext();
  }

  public setSoundVolume(v: number) {
    this.soundVolume = Math.max(0, Math.min(1, v));
  }

  public setMusicVolume(v: number) {
    this.musicVolume = Math.max(0, Math.min(1, v));
    if (this.musicGainNode && this.ctx) {
      this.musicGainNode.gain.setValueAtTime(this.musicVolume * 0.25, this.ctx.currentTime);
    }
  }

  public setSoundEnabled(enabled: boolean) {
    this.soundEnabled = enabled;
  }

  public setMusicEnabled(enabled: boolean) {
    this.musicEnabled = enabled;
    if (!enabled && this.musicPlaying) {
      this.stopMusic();
    } else if (enabled && !this.musicPlaying) {
      this.startMusic();
    }
  }

  // --- Sound Effects ---

  public playMove() {
    if (!this.soundEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(320, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(160, ctx.currentTime + 0.04);

    gain.gain.setValueAtTime(this.soundVolume * 0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.04);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.04);
  }

  public playRotate() {
    if (!this.soundEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'square';
    osc.frequency.setValueAtTime(440, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.06);

    gain.gain.setValueAtTime(this.soundVolume * 0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.06);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.06);
  }

  public playSoftDrop() {
    if (!this.soundEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(90, ctx.currentTime + 0.03);

    gain.gain.setValueAtTime(this.soundVolume * 0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.03);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.03);
  }

  public playHardDrop() {
    if (!this.soundEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'square';
    osc.frequency.setValueAtTime(180, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(45, ctx.currentTime + 0.12);

    gain.gain.setValueAtTime(this.soundVolume * 0.4, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  }

  public playHold() {
    if (!this.soundEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(260, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(520, ctx.currentTime + 0.05);
    osc.frequency.linearRampToValueAtTime(390, ctx.currentTime + 0.1);

    gain.gain.setValueAtTime(this.soundVolume * 0.25, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.1);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.1);
  }

  public playClear(lines: number, isTetris: boolean, isTSpin: boolean) {
    if (!this.soundEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const baseNotes = isTetris
      ? [523.25, 659.25, 783.99, 1046.5] // C5, E5, G5, C6 (Triumphant Quad)
      : isTSpin
      ? [440, 554.37, 659.25, 880]       // A chord (Electric T-spin)
      : lines === 3
      ? [523.25, 659.25, 783.99]         // Triple
      : lines === 2
      ? [523.25, 659.25]                 // Double
      : [523.25];                        // Single

    const stepDuration = isTetris ? 0.08 : 0.06;

    baseNotes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = isTetris ? 'sawtooth' : 'square';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * stepDuration);

      const startTime = ctx.currentTime + idx * stepDuration;
      const duration = isTetris ? 0.25 : 0.15;

      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.linearRampToValueAtTime(this.soundVolume * 0.35, startTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      osc.stop(startTime + duration);
    });
  }

  public playLevelUp() {
    if (!this.soundEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const notes = [392, 523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.07);

      const startTime = ctx.currentTime + idx * 0.07;
      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.linearRampToValueAtTime(this.soundVolume * 0.3, startTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.18);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      osc.stop(startTime + 0.18);
    });
  }

  public playGameOver() {
    if (!this.soundEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const notes = [587.33, 523.25, 493.88, 440, 392, 329.63, 261.63];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.1);

      const startTime = ctx.currentTime + idx * 0.1;
      gain.gain.setValueAtTime(this.soundVolume * 0.25, startTime);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.12);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      osc.stop(startTime + 0.12);
    });
  }

  // --- Procedural 8-Bit Background Chiptune ---

  public startMusic() {
    if (!this.musicEnabled || this.musicPlaying) return;
    const ctx = this.getContext();
    if (!ctx) return;

    this.musicPlaying = true;
    this.musicStep = 0;

    // Master music gain node
    this.musicGainNode = ctx.createGain();
    this.musicGainNode.gain.setValueAtTime(this.musicVolume * 0.25, ctx.currentTime);
    this.musicGainNode.connect(ctx.destination);

    this.scheduleNextMusicBar();
  }

  public pauseMusic() {
    this.stopMusic();
  }

  public stopMusic() {
    this.musicPlaying = false;
    if (this.musicTimer) {
      window.clearTimeout(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private scheduleNextMusicBar() {
    if (!this.musicPlaying || !this.musicEnabled) return;
    const ctx = this.getContext();
    if (!ctx || !this.musicGainNode) return;

    // Tempo: 140 BPM, 1 beat = 60/140 = 0.428s, 1 sixteenth note = ~0.107s
    const sixteenth = 0.107;

    const [melodyFreq, melodyLen] = this.melodyNotes[this.musicStep % this.melodyNotes.length];
    const durationSec = melodyLen * sixteenth;

    if (melodyFreq > 0) {
      const osc = ctx.createOscillator();
      const noteGain = ctx.createGain();

      osc.type = 'square';
      osc.frequency.setValueAtTime(melodyFreq, ctx.currentTime);

      noteGain.gain.setValueAtTime(0.001, ctx.currentTime);
      noteGain.gain.linearRampToValueAtTime(0.8, ctx.currentTime + 0.015);
      noteGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationSec - 0.01);

      osc.connect(noteGain);
      noteGain.connect(this.musicGainNode);

      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + durationSec);
    }

    // Accompanying bass note
    const bassIdx = Math.floor((this.musicStep * 2) % this.bassNotes.length);
    const [bassFreq, bassLen] = this.bassNotes[bassIdx];
    if (bassFreq > 0 && this.musicStep % 2 === 0) {
      const bassOsc = ctx.createOscillator();
      const bassGain = ctx.createGain();

      bassOsc.type = 'triangle';
      bassOsc.frequency.setValueAtTime(bassFreq, ctx.currentTime);

      const bassDur = bassLen * sixteenth * 0.5;
      bassGain.gain.setValueAtTime(0.001, ctx.currentTime);
      bassGain.gain.linearRampToValueAtTime(0.9, ctx.currentTime + 0.02);
      bassGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + bassDur);

      bassOsc.connect(bassGain);
      bassGain.connect(this.musicGainNode);

      bassOsc.start(ctx.currentTime);
      bassOsc.stop(ctx.currentTime + bassDur);
    }

    this.musicStep++;
    this.musicTimer = window.setTimeout(() => {
      this.scheduleNextMusicBar();
    }, durationSec * 1000);
  }
}

export const soundEngine = new SoundEngine();
