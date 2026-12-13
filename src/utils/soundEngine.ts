/**
 * Blocato Arcade - Procedural Audio Engine & Gemini AI Voice Announcer
 * Features distinct menu/running ambient music, original Arcade Pulse chiptune
 * soundtrack, focused gameplay button sounds, and AI voice callouts via Gemini TTS.
 */

import { resolveApiUrl } from './runtime';

export type MusicTrack = 'menu_ambient' | 'arcade_pulse';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private soundVolume = 0.5;
  private musicVolume = 0.35;
  private soundEnabled = true;
  private musicEnabled = true;
  private aiVoiceEnabled = true;

  // Music state
  private activeTrack: MusicTrack = 'menu_ambient';
  private musicPlaying = false;
  private musicTimer: number | null = null;
  private musicStep = 0;
  private musicGainNode: GainNode | null = null;

  // In-memory cache for base64 AI voice clips (ready_go, tetris, tspin, etc.)
  private voiceAudioCache = new Map<string, HTMLAudioElement>();

  // Track 1: Original Blocato Arcade "Arcade Pulse" Chiptune Melody (D minor / F major, 140 BPM)
  private arcadePulseMelody: [number, number][] = [
    [587.33, 4], [698.46, 2], [880.00, 2], [783.99, 4], [698.46, 2], [587.33, 2],
    [523.25, 4], [587.33, 2], [698.46, 2], [659.25, 6], [0, 2],
    [466.16, 4], [587.33, 2], [698.46, 2], [783.99, 4], [659.25, 2], [523.25, 2],
    [587.33, 4], [659.25, 2], [587.33, 2], [440.00, 6], [0, 2],
    [698.46, 4], [783.99, 2], [880.00, 2], [932.33, 4], [880.00, 2], [783.99, 2],
    [698.46, 4], [659.25, 2], [587.33, 2], [523.25, 4], [659.25, 4],
    [587.33, 2], [698.46, 2], [880.00, 4], [783.99, 2], [698.46, 2], [659.25, 4],
    [587.33, 6], [0, 2],
  ];

  private arcadePulseBass: [number, number][] = [
    [146.83, 4], [220.00, 4], [146.83, 4], [220.00, 4],
    [130.81, 4], [196.00, 4], [164.81, 4], [130.81, 4],
    [116.54, 4], [174.61, 4], [130.81, 4], [196.00, 4],
    [146.83, 4], [110.00, 4], [146.83, 8],
    [174.61, 4], [261.63, 4], [116.54, 4], [174.61, 4],
    [130.81, 4], [196.00, 4], [110.00, 4], [164.81, 4],
    [146.83, 4], [220.00, 4], [130.81, 4], [164.81, 4],
    [146.83, 8],
  ];

  // Track 2: Menu / Running Ambient Synthwave Melody (Chill & Atmospheric)
  // Am9 -> Fmaj7 -> Cmaj7 -> G6 progression (A4, C5, E5, G5, B4, C5, E5...)
  private ambientMelody: [number, number][] = [
    [440.00, 8], // A4
    [523.25, 4], // C5
    [659.25, 4], // E5
    [587.33, 8], // D5
    [493.88, 4], // B4
    [523.25, 4], // C5
    [349.23, 8], // F4
    [440.00, 4], // A4
    [523.25, 4], // C5
    [392.00, 8], // G4
    [493.88, 4], // B4
    [587.33, 4], // D5
    [523.25, 8], // C5
    [659.25, 4], // E5
    [783.99, 4], // G5
    [493.88, 8], // B4
    [392.00, 8], // G4
  ];

  private ambientBass: [number, number][] = [
    [110.00, 16], // A2
    [146.83, 16], // D3
    [87.31, 16],  // F2
    [98.00, 16],  // G2
    [130.81, 16], // C3
    [98.00, 16],  // G2
  ];

  private getContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
    this.preloadAIVoice('ready_go');
    this.preloadAIVoice('tetris');
  }

  public setSoundVolume(v: number) {
    this.soundVolume = Math.max(0, Math.min(1, v));
  }

  public setMusicVolume(v: number) {
    this.musicVolume = Math.max(0, Math.min(1, v));
    if (this.musicGainNode && this.ctx) {
      this.musicGainNode.gain.setValueAtTime(this.musicVolume * 0.22, this.ctx.currentTime);
    }
  }

  public setSoundEnabled(enabled: boolean) {
    this.soundEnabled = enabled;
  }

  public setMusicEnabled(enabled: boolean) {
    this.musicEnabled = enabled;
    if (!enabled && this.musicPlaying) {
      this.stopMusic();
    }
  }

  public setAIVoiceEnabled(enabled: boolean) {
    this.aiVoiceEnabled = enabled;
  }

  // Preload AI voices in background
  public async preloadAIVoice(cue: string) {
    if (typeof window === 'undefined' || this.voiceAudioCache.has(cue)) return;
    const endpoint = resolveApiUrl('/api/ai-voice');
    if (!endpoint) return;

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cue }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.audio) {
          const audio = new Audio(`data:audio/wav;base64,${data.audio}`);
          this.voiceAudioCache.set(cue, audio);
        }
      }
    } catch {
      // Ignore background preload failure
    }
  }

  // Play AI Voice Announcement with fallback
  public async playAIVoice(cue: string) {
    if (!this.aiVoiceEnabled || !this.soundEnabled) return;

    if (this.voiceAudioCache.has(cue)) {
      try {
        const audio = this.voiceAudioCache.get(cue)!;
        audio.currentTime = 0;
        audio.volume = Math.min(1, this.soundVolume * 1.2);
        await audio.play();
        return;
      } catch {
        // Fallback to synthetic SFX
      }
    }

    // Try fetching from server when backend is configured
    const endpoint = resolveApiUrl('/api/ai-voice');
    if (endpoint) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cue }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.audio) {
            const audio = new Audio(`data:audio/wav;base64,${data.audio}`);
            audio.volume = Math.min(1, this.soundVolume * 1.2);
            this.voiceAudioCache.set(cue, audio);
            await audio.play();
            return;
          }
        }
      } catch {
        // Fallback
      }
    }

    // Fallback synth sound if offline or no key
    if (cue === 'ready_go') this.playLevelUp();
    else if (cue === 'tetris') this.playClear(4, true, false);
    else if (cue === 'tspin') this.playClear(2, false, true);
    else if (cue === 'game_over') this.playGameOver();
  }

  // --- Focused Interactive Button SFX ---

  public playButtonClick() {
    if (!this.soundEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(480, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(320, ctx.currentTime + 0.03);

    gain.gain.setValueAtTime(this.soundVolume * 0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.03);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.03);
  }

  public playMove() {
    if (!this.soundEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(360, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(180, ctx.currentTime + 0.035);

    gain.gain.setValueAtTime(this.soundVolume * 0.22, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.035);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.035);
  }

  public playRotate() {
    if (!this.soundEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'square';
    osc.frequency.setValueAtTime(460, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(920, ctx.currentTime + 0.05);

    gain.gain.setValueAtTime(this.soundVolume * 0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.05);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.05);
  }

  public playSoftDrop() {
    if (!this.soundEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(95, ctx.currentTime + 0.025);

    gain.gain.setValueAtTime(this.soundVolume * 0.16, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.025);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.025);
  }

  public playHardDrop() {
    if (!this.soundEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'square';
    osc.frequency.setValueAtTime(200, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(40, ctx.currentTime + 0.12);

    gain.gain.setValueAtTime(this.soundVolume * 0.45, ctx.currentTime);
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
    osc.frequency.linearRampToValueAtTime(540, ctx.currentTime + 0.05);
    osc.frequency.linearRampToValueAtTime(400, ctx.currentTime + 0.1);

    gain.gain.setValueAtTime(this.soundVolume * 0.28, ctx.currentTime);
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
      ? [523.25, 659.25, 783.99, 1046.5]
      : isTSpin
      ? [440, 554.37, 659.25, 880]
      : lines === 3
      ? [523.25, 659.25, 783.99]
      : lines === 2
      ? [523.25, 659.25]
      : [523.25];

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

  // --- Background Music System with Track Switching ---

  public setTrack(track: MusicTrack) {
    const wasPlaying = this.musicPlaying;
    this.stopMusic();
    this.activeTrack = track;
    if (wasPlaying && this.musicEnabled) {
      this.startMusic();
    }
  }

  public startMusic(track?: MusicTrack) {
    if (!this.musicEnabled) return;
    if (track) {
      this.activeTrack = track;
    }
    const ctx = this.getContext();
    if (!ctx) return;

    this.stopMusic();
    this.musicPlaying = true;
    this.musicStep = 0;

    this.musicGainNode = ctx.createGain();
    this.musicGainNode.gain.setValueAtTime(this.musicVolume * 0.22, ctx.currentTime);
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

    const isAmbient = this.activeTrack === 'menu_ambient';
    const melodyList = isAmbient ? this.ambientMelody : this.arcadePulseMelody;
    const bassList = isAmbient ? this.ambientBass : this.arcadePulseBass;

    // Ambient track is gentler and slower (BPM 105 vs 140)
    const sixteenth = isAmbient ? 0.142 : 0.107;

    const [melodyFreq, melodyLen] = melodyList[this.musicStep % melodyList.length];
    const durationSec = melodyLen * sixteenth;

    if (melodyFreq > 0) {
      const osc = ctx.createOscillator();
      const noteGain = ctx.createGain();

      osc.type = isAmbient ? 'sine' : 'square';
      osc.frequency.setValueAtTime(melodyFreq, ctx.currentTime);

      noteGain.gain.setValueAtTime(0.001, ctx.currentTime);
      noteGain.gain.linearRampToValueAtTime(isAmbient ? 0.5 : 0.8, ctx.currentTime + 0.02);
      noteGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationSec - 0.01);

      osc.connect(noteGain);
      noteGain.connect(this.musicGainNode);

      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + durationSec);
    }

    // Accompanying bass
    const bassIdx = Math.floor((this.musicStep / 2) % bassList.length);
    const [bassFreq, bassLen] = bassList[bassIdx];
    if (bassFreq > 0 && this.musicStep % 2 === 0) {
      const bassOsc = ctx.createOscillator();
      const bassGain = ctx.createGain();

      bassOsc.type = 'triangle';
      bassOsc.frequency.setValueAtTime(bassFreq, ctx.currentTime);

      const bassDur = bassLen * sixteenth * 0.8;
      bassGain.gain.setValueAtTime(0.001, ctx.currentTime);
      bassGain.gain.linearRampToValueAtTime(isAmbient ? 0.6 : 0.9, ctx.currentTime + 0.03);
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
