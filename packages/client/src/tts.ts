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
