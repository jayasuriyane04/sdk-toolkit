/** Browser speech recognition reduced to the fields this adapter uses. */
export interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

/** Transcript events from the Web Speech fallback. */
export interface SpeechToText {
  readonly available: boolean;
  start(language: string): void;
  stop(): void;
  onResult(listener: (transcript: string, language: string) => void): void;
  onEnd(listener: () => void): void;
  onError(listener: (message: string) => void): void;
}

/**
 * Maps an app language tag to a recognition locale.
 * Hindi, Tamil, and English use the India locales.
 */
export function speechLocale(language: string): string {
  const tag = language.toLowerCase();
  if (tag.startsWith('hi')) return 'hi-IN';
  if (tag.startsWith('ta')) return 'ta-IN';
  return 'en-IN';
}

/**
 * Web Speech adapter. `factory` returns null when the browser has no recognition,
 * and the mic then shows a text input instead.
 */
export function createWebSpeech(factory: () => RecognitionLike | null = defaultRecognition): SpeechToText {
  let recognition: RecognitionLike | null = null;
  let resultListener: (transcript: string, language: string) => void = () => undefined;
  let endListener: () => void = () => undefined;
  let errorListener: (message: string) => void = () => undefined;
  const probe = factory();
  return {
    available: probe !== null,
    start(language: string) {
      recognition?.abort();
      recognition = factory();
      if (!recognition) {
        errorListener('Speech recognition is unavailable');
        return;
      }
      recognition.lang = speechLocale(language);
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.onresult = (event) => {
        const transcript = event.results[event.results.length - 1]?.[0]?.transcript ?? '';
        if (transcript.trim().length > 0) resultListener(transcript, language);
      };
      recognition.onerror = (event) => errorListener(event.error ?? 'Speech recognition failed');
      recognition.onend = () => endListener();
      recognition.start();
    },
    stop() {
      recognition?.stop();
    },
    onResult(listener) {
      resultListener = listener;
    },
    onEnd(listener) {
      endListener = listener;
    },
    onError(listener) {
      errorListener = listener;
    },
  };
}

function defaultRecognition(): RecognitionLike | null {
  if (typeof window === 'undefined') return null;
  const host = window as unknown as {
    SpeechRecognition?: new () => RecognitionLike;
    webkitSpeechRecognition?: new () => RecognitionLike;
  };
  const Ctor = host.SpeechRecognition ?? host.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}
