import { encodeBase64, pcmToWav, WAV_SAMPLE_RATE } from './wav.js';
import { wisprContext, type WisprTranscript } from './wispr.js';

/** Client streaming endpoint. The org key is never placed in this URL. */
export const WISPR_CLIENT_WS = 'wss://platform-api.wisprflow.ai/api/v1/dash/client_ws';

/** One second of 16 kHz mono audio. Every packet uses this duration. */
export const WISPR_PACKET_SAMPLES = WAV_SAMPLE_RATE;

/** Minimal socket surface so tests can stand in for `WebSocket`. */
export interface WisprSocket {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  onclose: ((event: Event) => void) | null;
  send(data: string): void;
  close(): void;
}

export type WisprSocketFactory = new (url: string) => WisprSocket;

/**
 * Builds the client WebSocket URL.
 * `client_key` is the minted client token, matching the Wispr client-auth query.
 */
export function wisprSocketUrl(accessToken: string): string {
  return `${WISPR_CLIENT_WS}?client_key=${encodeURIComponent(`Bearer ${accessToken}`)}`;
}

/**
 * Splits a WAV (or raw PCM) payload into equal one-second WAV packets.
 * A short tail is padded with silence so every packet has the same duration.
 */
export function wavPackets(audioBase64: string): string[] {
  const bytes = decodeBase64(audioBase64);
  const pcm = wavToPcm(bytes);
  if (pcm.length === 0) return [];
  const packets: string[] = [];
  for (let offset = 0; offset < pcm.length; offset += WISPR_PACKET_SAMPLES) {
    const slice = new Int16Array(WISPR_PACKET_SAMPLES);
    slice.set(pcm.subarray(offset, offset + WISPR_PACKET_SAMPLES));
    packets.push(encodeBase64(pcmToWav(slice, WAV_SAMPLE_RATE)));
  }
  return packets;
}

/**
 * Streams audio to Wispr over the client WebSocket.
 * A Hindi or Tamil session that fails is tried once more with `language` omitted.
 * Returns null when the socket is missing or the session fails, so the caller can use REST.
 */
export async function streamWispr(options: {
  audioBase64: string;
  accessToken: string;
  language: string;
  languages: readonly string[];
  context: ReturnType<typeof wisprContext>;
  socket?: WisprSocketFactory;
  timeoutMs?: number;
}): Promise<WisprTranscript | null> {
  const packets = wavPackets(options.audioBase64);
  if (packets.length === 0) return null;
  const factory = options.socket ?? defaultSocket();
  if (!factory) return null;
  const first = await runStream(options, factory, packets, true);
  if (first) return first;
  if (!isHindiOrTamil(options.language)) return null;
  return runStream(options, factory, packets, false);
}

async function runStream(
  options: {
    accessToken: string;
    languages: readonly string[];
    context: ReturnType<typeof wisprContext>;
    timeoutMs?: number;
  },
  factory: WisprSocketFactory,
  packets: string[],
  includeLanguage: boolean,
): Promise<WisprTranscript | null> {
  const timeoutMs = options.timeoutMs ?? 8_000;
  let socket: WisprSocket;
  try {
    socket = new factory(wisprSocketUrl(options.accessToken));
  } catch {
    return null;
  }
  const transcript = await new Promise<WisprTranscript | null>((resolve) => {
    let settled = false;
    let authed = false;
    const finish = (value: WisprTranscript | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      socket.close();
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    socket.onerror = () => finish(null);
    socket.onclose = () => finish(null);
    socket.onopen = () => {
      const auth: Record<string, unknown> = {
        type: 'auth',
        access_token: options.accessToken,
        context: options.context,
      };
      if (includeLanguage) auth['language'] = languageCodes(options.languages);
      socket.send(JSON.stringify(auth));
    };
    socket.onmessage = (event) => {
      const message = parseMessage(event.data);
      if (!message) return;
      if (message['status'] === 'error') {
        finish(null);
        return;
      }
      if (!authed && message['status'] === 'auth') {
        authed = true;
        packets.forEach((audio, position) => {
          socket.send(
            JSON.stringify({
              type: 'append',
              position,
              audio_packets: {
                packets: [audio],
                volumes: [1],
                packet_duration: 1,
                audio_encoding: 'wav',
                byte_encoding: 'base64',
              },
            }),
          );
        });
        socket.send(JSON.stringify({ type: 'commit', total_packets: packets.length }));
        return;
      }
      if (message['status'] === 'text') {
        const body = message['body'];
        const text = body && typeof body === 'object' && 'text' in body && typeof body.text === 'string' ? body.text : '';
        const detected =
          body && typeof body === 'object' && 'detected_language' in body && typeof body.detected_language === 'string'
            ? body.detected_language
            : '';
        if (text.trim().length > 0 && message['final'] === true) finish({ text, detectedLanguage: detected });
      }
    };
  });
  return transcript;
}

function defaultSocket(): WisprSocketFactory | null {
  if (typeof WebSocket === 'undefined') return null;
  return WebSocket as unknown as WisprSocketFactory;
}

function parseMessage(data: unknown): Record<string, unknown> | undefined {
  if (typeof data !== 'string') return undefined;
  try {
    const parsed = JSON.parse(data) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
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

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function wavToPcm(bytes: Uint8Array): Int16Array {
  const start = bytes.length >= 12 && String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0) === 'RIFF' ? 44 : 0;
  const samples = Math.floor((bytes.length - start) / 2);
  const pcm = new Int16Array(samples);
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, samples * 2);
  for (let index = 0; index < samples; index += 1) pcm[index] = view.getInt16(index * 2, true);
  return pcm;
}
