import type { AuditEvent, FormSnapshot, HandlerResult, SessionResponse, TurnStep } from '@voicelayer/core';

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
    const response = await this.fetchImpl(joinUrl(this.endpoint, path), {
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
