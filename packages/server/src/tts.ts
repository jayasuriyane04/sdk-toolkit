const ENDPOINT = 'https://api.sarvam.ai/text-to-speech';
const STREAM_ENDPOINT = 'https://api.sarvam.ai/text-to-speech/stream';
const MODEL = 'bulbul:v4-flash';
const SPEAKER = 'simran_en_customer';
const STREAM_RATE = 24_000;

/**
 * Synthesizes speech with Sarvam Bulbul v4 Flash.
 * The subscription key is sent only on this request. Returns base64 WAV, or null.
 */
export async function speakSarvam(
  text: string,
  language: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const spoken = text.trim().slice(0, 2500);
  if (spoken.length === 0) return null;
  try {
    return await post(spoken, language, apiKey, fetchImpl);
  } catch (error) {
    if (!isRateLimit(error)) return null;
    try {
      return await post(spoken, language, apiKey, fetchImpl);
    } catch {
      return null;
    }
  }
}

/**
 * Streams Bulbul PCM as it is generated. Faster than waiting for a full WAV.
 * Returns the upstream response when the body is audio, otherwise null.
 */
export async function streamSpeakSarvam(
  text: string,
  language: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Response | null> {
  const spoken = text.trim().slice(0, 3500);
  if (spoken.length === 0) return null;
  try {
    return await postStream(spoken, language, apiKey, fetchImpl);
  } catch (error) {
    if (!isRateLimit(error)) return null;
    try {
      return await postStream(spoken, language, apiKey, fetchImpl);
    } catch {
      return null;
    }
  }
}

async function postStream(text: string, language: string, apiKey: string, fetchImpl: typeof fetch): Promise<Response | null> {
  const response = await fetchImpl(STREAM_ENDPOINT, {
    method: 'POST',
    headers: { 'api-subscription-key': apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      text,
      language_code: languageCode(language),
      model: MODEL,
      speaker: SPEAKER,
      pace: 1,
      enable_preprocessing: true,
      speech_sample_rate: STREAM_RATE,
      output_audio_codec: 'linear16',
    }),
  });
  if (response.status === 429) throw new RateLimit();
  const type = response.headers.get('content-type') ?? '';
  if (!response.ok || type.includes('json') || !response.body) return null;
  return response;
}

export const SARVAM_STREAM_RATE = STREAM_RATE;

async function post(text: string, language: string, apiKey: string, fetchImpl: typeof fetch): Promise<string | null> {
  const response = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: { 'api-subscription-key': apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      text,
      language_code: languageCode(language),
      model: MODEL,
      speaker: SPEAKER,
      pace: 1,
      enable_preprocessing: true,
      speech_sample_rate: 24000,
      output_audio_codec: 'wav',
    }),
  });
  if (response.status === 429) throw new RateLimit();
  if (!response.ok) return null;
  const payload = (await response.json()) as { audios?: unknown };
  const audio = Array.isArray(payload.audios) ? payload.audios[0] : undefined;
  return typeof audio === 'string' && audio.length > 0 ? audio : null;
}

function languageCode(language: string): string {
  const tag = language.toLowerCase();
  if (tag.startsWith('hi')) return 'hi-IN';
  if (tag.startsWith('ta')) return 'ta-IN';
  if (tag.startsWith('te')) return 'te-IN';
  if (tag.startsWith('bn')) return 'bn-IN';
  if (tag.startsWith('kn')) return 'kn-IN';
  if (tag.startsWith('ml')) return 'ml-IN';
  if (tag.startsWith('mr')) return 'mr-IN';
  if (tag.startsWith('gu')) return 'gu-IN';
  if (tag.startsWith('pa')) return 'pa-IN';
  if (tag.startsWith('od')) return 'od-IN';
  return 'en-IN';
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
