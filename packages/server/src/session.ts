import { argsHash, canonicalJson, type AuditEvent, type FormSnapshot, type Intent } from '@voicelayer/core';
import { base64UrlDecode, base64UrlEncode, hmacHex, randomId, safeEqual } from './crypto.js';
import type { LLMMessage } from './llm.js';

/** How long a session token stays valid. */
export const SESSION_TTL_MS = 30 * 60 * 1000;

/** Opaque handle stored for one session. `realId` never leaves the server. */
export interface StoredHandle {
  kind: string;
  realId: string;
  label?: string;
}

/** One model tool call that is still being resolved for the open turn. */
export interface PendingToolCall {
  callId: string;
  name: string;
  input: unknown;
  done: boolean;
  isError?: boolean;
  modelText?: string;
  intentId?: string;
}

/** Turn that is waiting on the client or on a confirmation. */
export interface OpenTurn {
  turnId: string;
  scope: string;
  detectedLanguage: string;
  forms: FormSnapshot[];
  calls: PendingToolCall[];
  /** Index of the next call that has not been settled. */
  cursor: number;
  /** Client call ids dispatched and not yet answered. */
  awaiting: string[];
  /** UI payloads from server handlers, forwarded once on the next step. */
  ui: unknown[];
  toolSteps: number;
  /** Set when a later call was skipped because an earlier call needed confirmation. */
  skipAfter?: number;
}

/** Server-side session. Hosts may replace the store, not this shape's security fields. */
export interface SessionData {
  sessionId: string;
  userId: string;
  origin: string;
  expiresAt: number;
  handles: Record<string, StoredHandle>;
  /** `${kind}\\0${realId}` → public handle, so one real id keeps one handle. */
  handleByReal: Record<string, string>;
  intents: Record<string, Intent>;
  /** Idempotency keys that already entered a handler. */
  executedKeys: Record<string, true>;
  sensitiveIntents: number;
  turnTimestamps: number[];
  events: AuditEvent[];
  messages: LLMMessage[];
  /** Tool proposals already counted for the user turn in progress. */
  turnToolSteps: number;
  openTurn?: OpenTurn;
}

/** Persistence for sessions. Redis is intentionally not included. */
export interface SessionStore {
  /** Returns the session, or undefined when it is missing or expired. */
  read(sessionId: string): Promise<SessionData | undefined>;
  /** Inserts or replaces a session. */
  write(session: SessionData): Promise<void>;
  /** Removes a session. */
  delete(sessionId: string): Promise<void>;
}

/** In-memory store. Entries expire at the session token lifetime. */
export class MemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, SessionData>();

  constructor(private readonly now: () => number = Date.now) {}

  async read(sessionId: string): Promise<SessionData | undefined> {
    const session = this.sessions.get(sessionId);
    if (!session) return undefined;
    if (session.expiresAt <= this.now()) {
      this.sessions.delete(sessionId);
      return undefined;
    }
    return session;
  }

  async write(session: SessionData): Promise<void> {
    this.sessions.set(session.sessionId, session);
  }

  async delete(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }
}

interface TokenPayload {
  sessionId: string;
  userId: string;
  origin: string;
  exp: number;
}

/** Issues an HMAC-bound bearer token. The secret is not embedded in the token. */
export function issueSessionToken(secret: string, payload: TokenPayload): string {
  const body = canonicalJson(payload);
  const signature = hmacHex(secret, body);
  return `${base64UrlEncode(body)}.${signature}`;
}

/** Verifies a bearer token. Returns undefined when the signature, shape, or expiry is wrong. */
export function readSessionToken(secret: string, token: string, now: number): TokenPayload | undefined {
  const parts = token.split('.');
  if (parts.length !== 2) return undefined;
  const body = base64UrlDecode(parts[0] ?? '');
  const signature = parts[1] ?? '';
  if (!body || !safeEqual(signature, hmacHex(secret, body))) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
  if (!isTokenPayload(parsed)) return undefined;
  if (!safeEqual(canonicalJson(parsed), body)) return undefined;
  if (parsed.exp <= now) return undefined;
  return parsed;
}

/** Hashes resolved arguments for an intent. Re-exported usage stays in one place for grants. */
export function hashArgs(value: unknown): string {
  return argsHash(value);
}

function isTokenPayload(value: unknown): value is TokenPayload {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record['sessionId'] === 'string' &&
    typeof record['userId'] === 'string' &&
    typeof record['origin'] === 'string' &&
    typeof record['exp'] === 'number' &&
    Number.isFinite(record['exp'])
  );
}

/** Creates a new session id. */
export function createSessionId(): string {
  return randomId('ses');
}
