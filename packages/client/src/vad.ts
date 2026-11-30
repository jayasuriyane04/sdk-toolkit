/** Energy VAD over 16-bit PCM. Values match Sarvam realtime defaults, in milliseconds. */
export interface VadOptions {
  sampleRate: number;
  /** RMS in 0..1. Speech is anything at or above this. */
  threshold: number;
  silenceMs: number;
  minSpeechMs: number;
  /** Stop even if the speaker has not paused. */
  maxMs: number;
  /** Stop when nothing was said. */
  noSpeechMs: number;
}

export const DEFAULT_VAD: VadOptions = {
  sampleRate: 16_000,
  threshold: 0.018,
  silenceMs: 800,
  minSpeechMs: 250,
  maxMs: 12_000,
  noSpeechMs: 8_000,
};

/**
 * Voice-activity detector for one microphone take.
 * `start` means speech began. `end` means the utterance is over.
 */
export class EnergyVad {
  private speaking = false;
  private voiced = 0;
  private quiet = 0;
  private heard = 0;
  private readonly options: VadOptions;

  constructor(options: Partial<VadOptions> = {}) {
    this.options = { ...DEFAULT_VAD, ...options };
  }

  /** Clears counters for a new take. */
  reset(): void {
    this.speaking = false;
    this.voiced = 0;
    this.quiet = 0;
    this.heard = 0;
  }

  /** Feeds the next PCM frame. Returns an event when the state changes. */
  push(samples: Int16Array): 'start' | 'end' | null {
    const frameMs = this.options.sampleRate > 0 ? (samples.length / this.options.sampleRate) * 1000 : 0;
    this.heard += frameMs;
    const loud = rms(samples) >= this.options.threshold;
    if (!this.speaking) {
      if (loud) {
        this.voiced += frameMs;
        this.quiet = 0;
        if (this.voiced >= this.options.minSpeechMs) {
          this.speaking = true;
          return 'start';
        }
      } else {
        this.voiced = 0;
      }
      if (this.heard >= this.options.noSpeechMs) return 'end';
      return null;
    }
    if (loud) this.quiet = 0;
    else {
      this.quiet += frameMs;
      if (this.quiet >= this.options.silenceMs) {
        this.speaking = false;
        return 'end';
      }
    }
    if (this.heard >= this.options.maxMs) {
      this.speaking = false;
      return 'end';
    }
    return null;
  }
}

function rms(samples: Int16Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) {
    const unit = sample / 32_768;
    sum += unit * unit;
  }
  return Math.sqrt(sum / samples.length);
}
