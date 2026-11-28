/** Browser transcription endpoint. It accepts a client token, never the org key. */
export const WISPR_CLIENT_API = 'https://platform-api.wisprflow.ai/api/v1/dash/client_api';

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MAX_PCM_BYTES = 16_000 * 2 * 6 * 60;

/** Context sent with a transcription. Field values and user ids do not belong here. */
export interface WisprContextInput {
  appName: string;
  sessionId: string;
  dictionary: readonly string[];
  lastPrompt?: string;
}

export interface WisprTranscript {
  text: string;
  detectedLanguage: string;
}

/**
 * Builds the Wispr `context` object from public app data and the last assistant prompt.
 */
export function wisprContext(input: WisprContextInput): {
  app: { name: string; type: 'other' };
  dictionary_context: string[];
  conversation?: { id: string; participants: string[]; messages: Array<{ role: 'assistant'; content: string }> };
} {
  const context: ReturnType<typeof wisprContext> = {
    app: { name: input.appName, type: 'other' },
    dictionary_context: [...new Set(input.dictionary.map((entry) => entry.trim()).filter((entry) => entry.length > 0))],
  };
  if (input.sessionId.length > 0) {
    context.conversation = {
      id: input.sessionId,
      participants: [],
      messages: input.lastPrompt ? [{ role: 'assistant', content: input.lastPrompt }] : [],
    };
  }
  return context;
}

/**
 * Reads the session id from our bearer token without checking the signature.
 * The signature stays a server-side check. User id in the payload is ignored.
 */
export function sessionIdFromToken(token: string): string {
  const encoded = token.split('.')[0] ?? '';
  if (encoded.length === 0) return '';
  try {
    const parsed = JSON.parse(decodeBase64Url(encoded)) as { sessionId?: unknown };
    return typeof parsed.sessionId === 'string' ? parsed.sessionId : '';
  } catch {
    return '';
  }
}

/**
 * Sends 16 kHz WAV audio to Wispr.
 * A Hindi or Tamil request that fails is retried once with `language` omitted.
 * Audio over 25 MB or 6 minutes is not sent.
 */
export async function transcribeWispr(options: {
  audioBase64: string;
  language: string;
  languages: readonly string[];
  accessToken: string;
  context: ReturnType<typeof wisprContext>;
  fetchImpl?: typeof fetch;
}): Promise<WisprTranscript | null> {
  if (decodedBytes(options.audioBase64) > Math.min(MAX_AUDIO_BYTES, MAX_PCM_BYTES)) return null;
  const fetchImpl = options.fetchImpl ?? fetch;
  const language = languageCodes(options.languages);
  const first = await post(fetchImpl, options, language);
  if (first) return first;
  if (!isHindiOrTamil(options.language)) return null;
  return post(fetchImpl, options, undefined);
}

async function post(
  fetchImpl: typeof fetch,
  options: { audioBase64: string; accessToken: string; context: ReturnType<typeof wisprContext> },
  language: string[] | undefined,
): Promise<WisprTranscript | null> {
  try {
    const body: { audio: string; context: ReturnType<typeof wisprContext>; language?: string[] } = {
      audio: options.audioBase64,
      context: options.context,
    };
    if (language && language.length > 0) body.language = language;
    const response = await fetchImpl(WISPR_CLIENT_API, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${options.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { text?: unknown; detected_language?: unknown };
    if (typeof payload.text !== 'string' || payload.text.trim().length === 0) return null;
    return {
      text: payload.text,
      detectedLanguage: typeof payload.detected_language === 'string' ? payload.detected_language : '',
    };
  } catch {
    return null;
  }
}

function languageCodes(languages: readonly string[]): string[] {
  const codes: string[] = [];
  for (const language of languages) {
    const code = language.toLowerCase().split('-')[0] ?? '';
    if (code.length === 2 && !codes.includes(code)) codes.push(code);
  }
  return codes;
}

function isHindiOrTamil(language: string): boolean {
  const tag = language.toLowerCase();
  return tag.startsWith('hi') || tag.startsWith('ta');
}

function decodedBytes(audioBase64: string): number {
  const padding = audioBase64.endsWith('==') ? 2 : audioBase64.endsWith('=') ? 1 : 0;
  return Math.floor((audioBase64.length * 3) / 4) - padding;
}

function decodeBase64Url(value: string): string {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
