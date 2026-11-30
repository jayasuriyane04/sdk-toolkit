import type { AuditEvent, FormSnapshot, HandlerResult, SessionResponse, TurnStep } from '@voicelayer/core';

/** Audio returned by `POST /speak`. PCM is preferred; WAV is the fallback. */
export type SpeakResult =
  | { kind: 'pcm'; stream: ReadableStream<Uint8Array>; sampleRate: number }
  | { kind: 'wav'; audioBase64: string; contentType: string }
  | TurnStep;

/** One result posted back to the server. `ui` is intentionally absent. */
export interface PostedResult {
  callId: string;
  ok: boolean;
  model?: HandlerResult['model'];
  error?: string;
}

/** HTTP calls the voice loop makes. `fetch` is injectable for tests. */
export class VoiceTransport {
  private token = '';

  constructor(
    private readonly endpoint: string,
    private readonly fetchImpl: typeof fetch,
  ) {}

  /** Stores the bearer token from `POST /session`. */
  setToken(token: string): void {
    this.token = token;
  }

  /** Opens a session. The browser does not send a bearer token on this call. */
  session(): Promise<SessionResponse | TurnStep> {
    return this.send<SessionResponse | TurnStep>('/session', { method: 'POST', body: {} }, false);
  }

  /** Sends a user transcript. */
  turn(body: { transcript: string; detectedLanguage: string; scope: string; forms?: FormSnapshot[] }): Promise<TurnStep> {
    return this.send<TurnStep>('/turn', { method: 'POST', body });
  }

  /** Posts handler results. Callers must omit `ui`. */
  results(body: { turnId: string; results: PostedResult[] }): Promise<TurnStep> {
    return this.send<TurnStep>('/results', { method: 'POST', body });
  }

  /** Approves or rejects a pending intent. */
  confirm(body: { intentId: string; decision: 'approve' | 'reject' }): Promise<TurnStep> {
    return this.send<TurnStep>('/confirm', { method: 'POST', body });
  }

  /** Asks the server to speak with Sarvam. The speech key stays on the server. */
  async speak(text: string, language: string): Promise<SpeakResult> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.token.length > 0) headers.authorization = `Bearer ${this.token}`;
    const response = await this.fetchImpl.call(globalThis, joinUrl(this.endpoint, '/speak'), {
      method: 'POST',
      headers,
      credentials: 'omit',
      body: JSON.stringify({ text, language }),
    });
    const type = response.headers.get('content-type') ?? '';
    if (type.includes('audio/pcm') && response.body) {
      const rate = Number(response.headers.get('x-sample-rate') ?? 24_000);
      return { kind: 'pcm', stream: response.body, sampleRate: Number.isFinite(rate) && rate > 0 ? rate : 24_000 };
    }
    const payload = (await response.json()) as { audioBase64?: unknown; contentType?: unknown; type?: unknown };
    if (typeof payload.audioBase64 === 'string' && payload.audioBase64.length > 0) {
      return {
        kind: 'wav',
        audioBase64: payload.audioBase64,
        contentType: typeof payload.contentType === 'string' ? payload.contentType : 'audio/wav',
      };
    }
    return payload as TurnStep;
  }

  /** Sends microphone audio to the server. The speech key stays on the server. */
  transcribe(audioBase64: string): Promise<{ text: string; detectedLanguage: string } | TurnStep> {
    return this.send('/transcribe', { method: 'POST', body: { audioBase64 } });
  }

  /** Asks the server for a short-lived Wispr client token. The org key is not in this response. */
  sttToken(): Promise<{ accessToken: string; expiresIn: number } | { error: string }> {
    return this.send('/stt-token', { method: 'GET' });
  }

  /** Audit events for this session only. */
  events(): Promise<{ events: AuditEvent[] }> {
    return this.send('/events', { method: 'GET' });
  }

  private async send<T>(path: string, init: { method: string; body?: unknown }, auth = true): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (auth && this.token.length > 0) headers.authorization = `Bearer ${this.token}`;
    const response = await this.fetchImpl.call(globalThis, joinUrl(this.endpoint, path), {
      method: init.method,
      headers,
      credentials: 'omit',
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    const payload = (await response.json()) as T;
    return payload;
  }
}

function joinUrl(endpoint: string, path: string): string {
  return `${endpoint.replace(/\/+$/, '')}${path}`;
}
