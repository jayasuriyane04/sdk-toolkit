const ENDPOINT = 'https://api.sarvam.ai/speech-to-text';

export interface SarvamTranscript {
  text: string;
  language: string;
}

/**
 * Sends a 16 kHz WAV to Sarvam speech-to-text.
 * `language_code` stays `unknown` so Hindi, Tamil, and English can be detected.
 * The subscription key is sent only on this request.
 */
export async function transcribeSarvam(
  wav: Uint8Array,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SarvamTranscript | null> {
  try {
    return await post(wav, apiKey, fetchImpl);
  } catch (error) {
    if (!isRateLimit(error)) return null;
    try {
      return await post(wav, apiKey, fetchImpl);
    } catch {
      return null;
    }
  }
}

async function post(wav: Uint8Array, apiKey: string, fetchImpl: typeof fetch): Promise<SarvamTranscript | null> {
  const bytes = new Uint8Array(wav.byteLength);
  bytes.set(wav);
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'audio/wav' }), 'audio.wav');
  form.append('model', 'saaras:v4');
  form.append('mode', 'transcribe');
  form.append('language_code', 'unknown');
  const response = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: { 'api-subscription-key': apiKey },
    body: form,
  });
  if (response.status === 429) throw new RateLimit();
  if (!response.ok) return null;
  const payload = (await response.json()) as { transcript?: unknown; language_code?: unknown };
  if (typeof payload.transcript !== 'string' || payload.transcript.trim().length === 0) return null;
  return { text: payload.transcript.trim(), language: languageTag(payload.language_code) };
}

function languageTag(value: unknown): string {
  if (typeof value !== 'string') return 'en';
  const tag = value.toLowerCase().split('-')[0] ?? '';
  return tag.length > 0 ? tag : 'en';
}

class RateLimit extends Error {
  constructor() {
    super('rate limit');
    this.name = 'RateLimit';
  }
}

function isRateLimit(error: unknown): boolean {
  return error instanceof RateLimit;
}
