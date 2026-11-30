import { describe, expect, it } from 'vitest';
import { speakSarvam, streamSpeakSarvam } from './tts.js';

describe('speakSarvam', () => {
  it('asks Bulbul v4 Flash for a customer voice', async () => {
    const headers: Array<Record<string, string>> = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      headers.push(Object.fromEntries(new Headers(init?.headers).entries()));
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body).toMatchObject({
        text: 'Good evening. How may I help you?',
        language_code: 'en-IN',
        model: 'bulbul:v4-flash',
        speaker: 'simran_en_customer',
        enable_preprocessing: true,
        output_audio_codec: 'wav',
      });
      return new Response(JSON.stringify({ audios: ['UklGRg=='] }), { status: 200 });
    };
    const audio = await speakSarvam('Good evening. How may I help you?', 'en', 'test-key', fetchImpl);
    expect(headers[0]?.['api-subscription-key']).toBe('test-key');
    expect(headers[0]?.['authorization']).toBeUndefined();
    expect(audio).toBe('UklGRg==');
  });

  it('retries a rate limit once', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) return new Response('{}', { status: 429 });
      return new Response(JSON.stringify({ audios: ['QQ=='] }), { status: 200 });
    };
    await expect(speakSarvam('hello', 'hi', 'test-key', fetchImpl)).resolves.toBe('QQ==');
    expect(calls).toBe(2);
  });

  it('returns null when the key is rejected', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return new Response('{}', { status: 403 });
    };
    await expect(speakSarvam('hello', 'en', 'test-key', fetchImpl)).resolves.toBeNull();
    expect(calls).toBe(1);
  });

  it('streams linear16 PCM from Bulbul v4 Flash', async () => {
    const fetchImpl: typeof fetch = async (_input, init) => {
      expect(String(_input)).toContain('/text-to-speech/stream');
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body).toMatchObject({
        model: 'bulbul:v4-flash',
        speaker: 'simran_en_customer',
        output_audio_codec: 'linear16',
        speech_sample_rate: 24_000,
      });
      return new Response(new Uint8Array([1, 0, 2, 0]), {
        status: 200,
        headers: { 'content-type': 'audio/pcm' },
      });
    };
    const streamed = await streamSpeakSarvam('Hello there', 'en', 'test-key', fetchImpl);
    expect(streamed).not.toBeNull();
    expect(streamed?.headers.get('content-type')).toBe('audio/pcm');
  });
});
