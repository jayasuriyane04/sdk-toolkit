import { describe, expect, it } from 'vitest';
import { transcribeSarvam } from './stt.js';

const wav = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]);

describe('transcribeSarvam', () => {
  it('posts a wav and maps the detected language', async () => {
    const headers: Array<Record<string, string>> = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      headers.push(Object.fromEntries(new Headers(init?.headers).entries()));
      const form = init?.body as FormData;
      expect(form.get('model')).toBe('saaras:v4');
      expect(form.get('mode')).toBe('transcribe');
      expect(form.get('language_code')).toBe('unknown');
      expect(form.get('file')).toBeInstanceOf(Blob);
      return new Response(JSON.stringify({ transcript: 'hello there', language_code: 'en-IN' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const result = await transcribeSarvam(wav, 'test-key', fetchImpl);
    expect(headers[0]?.['api-subscription-key']).toBe('test-key');
    expect(headers[0]?.['content-type']).toBeUndefined();
    expect(result).toEqual({ text: 'hello there', language: 'en' });
  });

  it('retries a rate limit once', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) return new Response('{}', { status: 429 });
      return new Response(JSON.stringify({ transcript: 'naam', language_code: 'hi-IN' }), { status: 200 });
    };
    const result = await transcribeSarvam(wav, 'test-key', fetchImpl);
    expect(calls).toBe(2);
    expect(result).toEqual({ text: 'naam', language: 'hi' });
  });

  it('returns null when the key is rejected', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({ error: { code: 'invalid_api_key_error' } }), { status: 403 });
    };
    await expect(transcribeSarvam(wav, 'test-key', fetchImpl)).resolves.toBeNull();
    expect(calls).toBe(1);
  });
});
