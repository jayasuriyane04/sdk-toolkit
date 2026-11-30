/** Subset of `speechSynthesis` used by the adapter. */
export interface SynthLike {
  speak(utterance: { text: string; lang: string; onend: (() => void) | null }): void;
  cancel(): void;
  getVoices(): ReadonlyArray<{ lang: string }>;
}

/** Speaks replies and cancels them when the microphone is pressed. */
export interface TextToSpeech {
  speak(text: string, language: string): void;
  /** Speaks a read-back with digit runs grouped in chunks of 3 or 4. */
  speakReadback(text: string, language: string): void;
  cancel(): void;
}

/** Plays a WAV clip. `play` resolves when the clip ends or is cancelled. */
export interface SpeechOutput {
  prime(): void;
  play(wav: Uint8Array): Promise<boolean>;
  playPcm?(stream: ReadableStream<Uint8Array>, sampleRate: number): Promise<boolean>;
  cancel(): void;
}

/** Server speech that can be awaited, used for the opening line. */
export interface RemoteSpeech extends TextToSpeech {
  prime(): void;
  speakAndWait(text: string, language: string): Promise<void>;
}

/**
 * Splits digit runs of 5 or more into chunks of 3 or 4 for spoken read-back.
 * Shorter runs stay together.
 */
export function groupDigitRuns(text: string): string {
  return text.replace(/\d{5,}/g, (run) => {
    const parts: string[] = [];
    let index = 0;
    while (run.length - index > 4) {
      const remain = run.length - index;
      const size = remain % 3 === 1 ? 4 : 3;
      parts.push(run.slice(index, index + size));
      index += size;
    }
    parts.push(run.slice(index));
    return parts.join(' ');
  });
}

/**
 * TTS adapter over `speechSynthesis`.
 * Pass a fake synth in tests. A missing synth makes every call a no-op.
 */
export function createSpeechSynthesis(synth: SynthLike | null = defaultSynth()): TextToSpeech {
  return {
    speak(text: string, language: string) {
      if (!synth || text.length === 0) return;
      synth.cancel();
      synth.speak({ text, lang: speechLanguage(language), onend: null });
    },
    speakReadback(text: string, language: string) {
      this.speak(groupDigitRuns(text), language);
    },
    cancel() {
      synth?.cancel();
    },
  };
}

/**
 * Speaks through a server clip when one is returned, otherwise the fallback voice.
 * `prime` must run inside the click that starts speech so playback is allowed.
 */
export function createRemoteSpeech(options: {
  fetchAudio: (text: string, language: string) => Promise<string | null>;
  fetchPcm?: (
    text: string,
    language: string,
  ) => Promise<{ stream: ReadableStream<Uint8Array>; sampleRate: number } | null>;
  fallback: TextToSpeech;
  output?: SpeechOutput;
}): RemoteSpeech {
  const output = options.output ?? browserOutput();
  let generation = 0;
  return {
    prime() {
      output.prime();
    },
    speak(text: string, language: string) {
      void this.speakAndWait(text, language);
    },
    async speakAndWait(text: string, language: string) {
      const mine = ++generation;
      options.fallback.cancel();
      output.cancel();
      output.prime();
      if (text.trim().length === 0) return;
      if (options.fetchPcm && output.playPcm) {
        let pcm: { stream: ReadableStream<Uint8Array>; sampleRate: number } | null;
        try {
          pcm = await options.fetchPcm(text, language);
        } catch {
          pcm = null;
        }
        if (mine !== generation) return;
        if (pcm) {
          const played = await output.playPcm(pcm.stream, pcm.sampleRate);
          if (mine !== generation) return;
          if (played) return;
        }
      }
      let audio: string | null;
      try {
        audio = await options.fetchAudio(text, language);
      } catch {
        audio = null;
      }
      if (mine !== generation) return;
      const wav = audio ? decodeBase64(audio) : null;
      if (!wav) {
        options.fallback.speak(text, language);
        return;
      }
      const played = await output.play(wav);
      if (mine === generation && !played) options.fallback.speak(text, language);
    },
    speakReadback(text: string, language: string) {
      this.speak(groupDigitRuns(text), language);
    },
    cancel() {
      generation += 1;
      output.cancel();
      options.fallback.cancel();
    },
  };
}

function decodeBase64(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes.byteLength > 0 ? bytes : null;
  } catch {
    return null;
  }
}

function browserOutput(): SpeechOutput {
  let ctx: AudioContext | null = null;
  let source: AudioBufferSourceNode | null = null;
  let pcmGen = 0;
  return {
    prime() {
      const Ctx = globalThis.AudioContext;
      if (!Ctx) return;
      ctx ??= new Ctx();
      void ctx.resume();
    },
    async play(wav: Uint8Array) {
      this.prime();
      if (!ctx) return false;
      const copy = new ArrayBuffer(wav.byteLength);
      new Uint8Array(copy).set(wav);
      const buffer = await ctx.decodeAudioData(copy);
      try {
        source?.stop();
      } catch {
        // The previous clip already ended.
      }
      const next = ctx.createBufferSource();
      next.buffer = buffer;
      next.connect(ctx.destination);
      source = next;
      await new Promise<void>((resolve) => {
        next.onended = () => resolve();
        next.start();
      });
      return true;
    },
    async playPcm(stream: ReadableStream<Uint8Array>, sampleRate: number) {
      this.prime();
      if (!ctx) return false;
      const mine = ++pcmGen;
      const reader = stream.getReader();
      let leftover = new Uint8Array(0);
      let when = ctx.currentTime;
      const pending: Promise<void>[] = [];
      while (mine === pcmGen) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const joined = new Uint8Array(leftover.byteLength + value.byteLength);
        joined.set(leftover);
        joined.set(value, leftover.byteLength);
        const even = joined.byteLength - (joined.byteLength % 2);
        leftover = joined.slice(even);
        if (even === 0) continue;
        const pcm = new Int16Array(joined.buffer, joined.byteOffset, even / 2);
        const buffer = ctx.createBuffer(1, pcm.length, sampleRate);
        const channel = buffer.getChannelData(0);
        for (let index = 0; index < pcm.length; index += 1) channel[index] = (pcm[index] ?? 0) / 32_768;
        const next = ctx.createBufferSource();
        next.buffer = buffer;
        next.connect(ctx.destination);
        source = next;
        const startAt = Math.max(ctx.currentTime, when);
        pending.push(
          new Promise<void>((resolve) => {
            next.onended = () => resolve();
          }),
        );
        next.start(startAt);
        when = startAt + buffer.duration;
      }
      if (mine !== pcmGen) {
        reader.releaseLock();
        return true;
      }
      await Promise.all(pending);
      return pending.length > 0;
    },
    cancel() {
      pcmGen += 1;
      try {
        source?.stop();
      } catch {
        // The clip already ended.
      }
      source = null;
    },
  };
}

function speechLanguage(language: string): string {
  const tag = language.toLowerCase();
  if (tag.startsWith('hi')) return 'hi-IN';
  if (tag.startsWith('ta')) return 'ta-IN';
  return 'en-IN';
}

function defaultSynth(): SynthLike | null {
  if (typeof window === 'undefined' || !window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') {
    return null;
  }
  const synth = window.speechSynthesis;
  return {
    getVoices: () => synth.getVoices(),
    cancel: () => synth.cancel(),
    speak: (utterance) => {
      const item = new SpeechSynthesisUtterance(utterance.text);
      item.lang = utterance.lang;
      const voice = synth.getVoices().find((entry) => entry.lang.toLowerCase() === utterance.lang.toLowerCase());
      if (voice) item.voice = voice;
      item.onend = () => utterance.onend?.();
      synth.speak(item);
    },
  };
}
