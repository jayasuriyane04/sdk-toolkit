import { describe, expect, it } from 'vitest';
import { createWebSpeech, speechLocale, type RecognitionLike } from './speech.js';
import { createRemoteSpeech, createSpeechSynthesis, groupDigitRuns, type SpeechOutput, type SynthLike } from './tts.js';

describe('speech adapters', () => {
  it('maps locales and reports a transcript from a fake recognizer', () => {
    expect(speechLocale('hi')).toBe('hi-IN');
    expect(speechLocale('ta')).toBe('ta-IN');
    expect(speechLocale('en')).toBe('en-IN');
    let recognition: RecognitionLike | null = null;
    const speech = createWebSpeech(() => {
      recognition = {
        lang: '',
        continuous: false,
        interimResults: false,
        onresult: null,
        onerror: null,
        onend: null,
        start() {
          this.onresult?.({ results: [[{ transcript: 'hello' }]] });
        },
        stop() {
          return undefined;
        },
        abort() {
          return undefined;
        },
      };
      return recognition;
    });
    expect(speech.available).toBe(true);
    const heard: string[] = [];
    speech.onResult((text) => heard.push(text));
    speech.start('hi');
    expect(recognition!.lang).toBe('hi-IN');
    expect(heard).toEqual(['hello']);
  });

  it('groups read-back digits and cancels speech', () => {
    expect(groupDigitRuns('call 9844123456 today')).toBe('call 9844 123 456 today');
    const spoken: string[] = [];
    let cancelled = 0;
    const synth: SynthLike = {
      speak(utterance) {
        spoken.push(utterance.text);
      },
      cancel() {
        cancelled += 1;
      },
      getVoices: () => [{ lang: 'en-IN' }],
    };
    const speaker = createSpeechSynthesis(synth);
    speaker.speakReadback('9844123456', 'en');
    speaker.cancel();
    expect(spoken).toEqual(['9844 123 456']);
    expect(cancelled).toBe(2);
  });

  it('plays server audio and falls back when none arrives', async () => {
    const played: Uint8Array[] = [];
    const fallback: string[] = [];
    const output: SpeechOutput = {
      prime() {
        return undefined;
      },
      play(wav) {
        played.push(wav);
        return Promise.resolve(true);
      },
      cancel() {
        return undefined;
      },
    };
    const speaker = createRemoteSpeech({
      output,
      fallback: {
        speak(text) {
          fallback.push(text);
        },
        speakReadback() {
          return undefined;
        },
        cancel() {
          return undefined;
        },
      },
      fetchAudio: async (text) => (text === 'hello' ? btoa('wav') : null),
    });
    await speaker.speakAndWait('hello', 'en');
    await speaker.speakAndWait('missing', 'en');
    expect(played).toHaveLength(1);
    const first = played[0];
    expect(first).toBeDefined();
    expect(new TextDecoder().decode(first ?? new Uint8Array())).toBe('wav');
    expect(fallback).toEqual(['missing']);
  });
});
