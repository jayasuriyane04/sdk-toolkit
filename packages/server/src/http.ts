import type { AuditEvent, FormSnapshot, SessionResponse, TurnStep } from '@voicelayer/core';
import { DEFAULT_LIMITS, type VoiceServerConfig } from './config.js';
import { loadVoiceSecret } from './secret.js';
import { acceptResults, beginTurn, confirmIntent, type LoopDeps } from './loop.js';
import { buildSystemPrompt, toolsFromManifest } from './llm.js';
import { mergeActions } from './builtin.js';
import { createSessionId, issueSessionToken, MemorySessionStore, readSessionToken, SESSION_TTL_MS, type SessionData, type SessionStore } from './session.js';
import { SarvamAdapter } from './sarvam.js';
import { consoleAuditSink } from './audit.js';
import { mintWisprToken } from './wispr.js';
import { transcribeSarvam } from './stt.js';
import { SARVAM_STREAM_RATE, speakSarvam, streamSpeakSarvam } from './tts.js';

/** Present only when the server has a non-empty Sarvam subscription key. */
function sarvamKey(): string | undefined {
  const key = process.env['SARVAM_API_KEY']?.trim();
  return key && key.length > 0 ? key : undefined;
}

/** A mounted voice handler and the session store it uses. */
export interface VoiceServer {
  /** Fetch-compatible handler for `GET` and `POST`. */
  handler: (req: Request) => Promise<Response>;
  /** Session store, so a host can inspect or replace persistence. */
  store: SessionStore;
}

/**
 * Creates the voice HTTP handler.
 * `authenticate` runs only for `POST /session`. Later routes trust the bearer token.
 */
export function createVoiceServer<M extends VoiceServerConfig['actions']>(config: VoiceServerConfig<M>): VoiceServer {
  const secret = loadVoiceSecret();
  const now = config.clock ?? Date.now;
  const store = config.store ?? new MemorySessionStore(now);
  const actions = mergeActions(config.actions);
  const limits = {
    sensitivePerSession: config.limits?.sensitivePerSession ?? DEFAULT_LIMITS.sensitivePerSession,
    turnsPerMinute: config.limits?.turnsPerMinute ?? DEFAULT_LIMITS.turnsPerMinute,
    maxToolStepsPerTurn: config.limits?.maxToolStepsPerTurn ?? DEFAULT_LIMITS.maxToolStepsPerTurn,
  };
  const deps: LoopDeps = {
    actions,
    handlers: { ...(config.serverHandlers ?? {}) },
    secret,
    limits,
    now,
    sink: consoleAuditSink(),
    system: buildSystemPrompt(config.app),
    tools: toolsFromManifest(actions),
    ...(config.llm ? { llm: config.llm } : sarvamKey() ? { llm: new SarvamAdapter() } : {}),
  };
  return {
    store,
    handler: (req) =>
      handle(req, {
        config,
        secret,
        now,
        store,
        deps,
        wisprFetch: config.wisprFetch ?? fetch,
        sttFetch: config.sttFetch ?? fetch,
        ttsFetch: config.ttsFetch ?? fetch,
      }),
  };
}

interface Runtime {
  config: VoiceServerConfig;
  secret: string;
  now: () => number;
  store: SessionStore;
  deps: LoopDeps;
  wisprFetch: typeof fetch;
  sttFetch: typeof fetch;
  ttsFetch: typeof fetch;
}

/**
 * Browsers omit `Origin` on same-origin GET requests (the dev panel's `/events`, Wispr's
 * `/stt-token`). Fall back to the request's own origin only when the browser marks the
 * request `Sec-Fetch-Site: same-origin`; it must still be in `allowedOrigins`, and the
 * bearer token stays bound to that origin.
 */
function requestOrigin(req: Request): string | null {
  const header = req.headers.get('origin');
  if (header !== null) return header;
  if (req.headers.get('sec-fetch-site') !== 'same-origin') return null;
  try {
    return new URL(req.url).origin;
  } catch {
    return null;
  }
}

async function handle(req: Request, runtime: Runtime): Promise<Response> {
  const origin = requestOrigin(req);
  const allowed = origin !== null && runtime.config.allowedOrigins.includes(origin);
  if (req.method === 'OPTIONS') return cors(new Response(null, { status: 204 }), origin, allowed);
  const route = routeOf(req.url);
  try {
    if (req.method === 'POST' && route === 'session') return cors(await createSession(req, runtime, origin), origin, allowed);
    if (!allowed || !origin) return cors(error(403, 'ORIGIN_REJECTED', 'Origin is not allowed.'), origin, false);
    const session = await authenticate(req, runtime, origin);
    if (!session) return cors(error(401, 'UNAUTHORIZED', 'Authentication is required.'), origin, allowed);
    if (req.method === 'GET' && route === 'events') {
      return cors(json(200, { events: session.events satisfies AuditEvent[] }), origin, allowed);
    }
    if (req.method === 'GET' && route === 'stt-token') return cors(await issueSttToken(session, runtime), origin, allowed);
    if (req.method === 'POST' && route === 'transcribe') return cors(await transcribeAudio(req, runtime), origin, allowed);
    if (req.method === 'POST' && route === 'speak') return cors(await speakAudio(req, runtime), origin, allowed);
    if (req.method !== 'POST') return cors(error(405, 'METHOD_NOT_ALLOWED', 'Method is not allowed.'), origin, allowed);
    const body = await readJson(req);
    if (body === undefined) return cors(error(400, 'SCHEMA_INVALID', 'Body must be JSON.'), origin, allowed);
    let step: TurnStep;
    if (route === 'turn') step = await beginTurn(session, runtime.deps, parseTurn(body));
    else if (route === 'results') step = await acceptResults(session, runtime.deps, body as { turnId?: unknown; results?: unknown });
    else if (route === 'confirm') step = await confirmIntent(session, runtime.deps, body as { intentId?: unknown; decision?: unknown });
    else return cors(error(404, 'NOT_FOUND', 'Unknown route.'), origin, allowed);
    await runtime.store.write(session);
    const status = step.type === 'error' && step.code === 'UNAUTHORIZED' ? 401 : 200;
    return cors(json(status, step), origin, allowed);
  } catch {
    return cors(error(400, 'SCHEMA_INVALID', 'The request could not be processed.'), origin, allowed);
  }
}

async function createSession(req: Request, runtime: Runtime, origin: string | null): Promise<Response> {
  if (!origin || !runtime.config.allowedOrigins.includes(origin)) {
    return error(403, 'ORIGIN_REJECTED', 'Origin is not allowed.');
  }
  let user: { userId: string } | null;
  try {
    user = await runtime.config.authenticate(req);
  } catch {
    user = null;
  }
  if (!user || typeof user.userId !== 'string' || user.userId.length === 0) {
    return error(401, 'UNAUTHORIZED', 'Authentication is required.');
  }
  const now = runtime.now();
  const session: SessionData = {
    sessionId: createSessionId(),
    userId: user.userId,
    origin,
    expiresAt: now + SESSION_TTL_MS,
    handles: {},
    handleByReal: {},
    intents: {},
    executedKeys: {},
    sensitiveIntents: 0,
    turnTimestamps: [],
    events: [],
    messages: [],
    turnToolSteps: 0,
  };
  await runtime.store.write(session);
  const body: SessionResponse = {
    sessionToken: issueSessionToken(runtime.secret, {
      sessionId: session.sessionId,
      userId: session.userId,
      origin,
      exp: session.expiresAt,
    }),
    expiresAt: session.expiresAt,
    capabilities: {
      llm: Boolean(sarvamKey()),
      wispr: Boolean(process.env['WISPR_API_KEY']),
    },
    app: { name: runtime.config.app.name, vocabulary: runtime.config.app.vocabulary },
  };
  return json(200, body);
}

async function authenticate(req: Request, runtime: Runtime, origin: string): Promise<SessionData | undefined> {
  const header = req.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/.exec(header);
  if (!match?.[1]) return undefined;
  const payload = readSessionToken(runtime.secret, match[1], runtime.now());
  if (!payload || payload.origin !== origin) return undefined;
  const session = await runtime.store.read(payload.sessionId);
  if (!session || session.userId !== payload.userId || session.origin !== origin) return undefined;
  return session;
}

function parseTurn(body: unknown): { transcript: string; detectedLanguage: string; scope: string; forms: FormSnapshot[] } {
  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const transcript = typeof record['transcript'] === 'string' ? record['transcript'] : '';
  const detectedLanguage = typeof record['detectedLanguage'] === 'string' ? record['detectedLanguage'] : 'en';
  const scope = typeof record['scope'] === 'string' ? record['scope'] : '';
  const forms = Array.isArray(record['forms']) ? record['forms'].filter(isFormSnapshot) : [];
  return { transcript, detectedLanguage, scope, forms };
}

function isFormSnapshot(value: unknown): value is FormSnapshot {
  if (!value || typeof value !== 'object') return false;
  const form = value as { form?: unknown; fields?: unknown };
  return typeof form.form === 'string' && Array.isArray(form.fields);
}

async function speakAudio(req: Request, runtime: Runtime): Promise<Response> {
  const apiKey = sarvamKey();
  if (!apiKey) return error(404, 'KEY_NOT_SET', 'SARVAM_API_KEY not set');
  const text = await req.text();
  if (text.length > 8_000) return error(400, 'SCHEMA_INVALID', 'Text is too long.');
  let body: unknown;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    return error(400, 'SCHEMA_INVALID', 'Body must be JSON.');
  }
  const record = body && typeof body === 'object' ? (body as { text?: unknown; language?: unknown }) : {};
  const spoken = typeof record.text === 'string' ? record.text : '';
  const language = typeof record.language === 'string' ? record.language : 'en';
  if (spoken.trim().length === 0) return error(400, 'SCHEMA_INVALID', 'Text is required.');
  const streamed = await streamSpeakSarvam(spoken, language, apiKey, runtime.ttsFetch);
  if (streamed?.body) {
    return new Response(streamed.body, {
      status: 200,
      headers: {
        'content-type': 'audio/pcm',
        'x-sample-rate': String(SARVAM_STREAM_RATE),
      },
    });
  }
  const audio = await speakSarvam(spoken, language, apiKey, runtime.ttsFetch);
  if (!audio) return json(200, { type: 'error', code: 'TTS_UNAVAILABLE', message: 'The voice could not be spoken.' });
  return json(200, { audioBase64: audio, contentType: 'audio/wav' });
}

async function transcribeAudio(req: Request, runtime: Runtime): Promise<Response> {
  const apiKey = sarvamKey();
  if (!apiKey) return error(404, 'KEY_NOT_SET', 'SARVAM_API_KEY not set');
  const text = await req.text();
  if (text.length > 2_500_000) return error(400, 'SCHEMA_INVALID', 'Audio is too long.');
  let body: unknown;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    return error(400, 'SCHEMA_INVALID', 'Body must be JSON.');
  }
  const audioBase64 =
    body && typeof body === 'object' && typeof (body as { audioBase64?: unknown }).audioBase64 === 'string'
      ? (body as { audioBase64: string }).audioBase64
      : '';
  const wav = decodeBase64(audioBase64);
  if (!wav || wav.byteLength < 45) return error(400, 'SCHEMA_INVALID', 'Audio is required.');
  const transcript = await transcribeSarvam(wav, apiKey, runtime.sttFetch);
  if (!transcript) return json(200, { type: 'error', code: 'STT_UNAVAILABLE', message: 'I did not catch that. Please try again.' });
  return json(200, { text: transcript.text, detectedLanguage: transcript.language });
}

function decodeBase64(value: string): Uint8Array | undefined {
  if (value.length === 0) return undefined;
  const buffer = Buffer.from(value, 'base64');
  return buffer.byteLength > 0 ? new Uint8Array(buffer) : undefined;
}

async function issueSttToken(session: SessionData, runtime: Runtime): Promise<Response> {
  const apiKey = process.env['WISPR_API_KEY'];
  if (!apiKey) return json(404, { error: 'KEY_NOT_SET' });
  const minted = await mintWisprToken(session.sessionId, apiKey, runtime.wisprFetch);
  if (!minted) return json(502, { type: 'error', code: 'STT_UNAVAILABLE', message: 'Speech token could not be minted.' });
  return json(200, { accessToken: minted.accessToken, expiresIn: minted.expiresIn });
}

function routeOf(url: string): string {
  const path = new URL(url).pathname.replace(/\/+$/, '');
  const parts = path.split('/').filter((part) => part.length > 0);
  return parts[parts.length - 1] ?? '';
}

async function readJson(req: Request): Promise<unknown | undefined> {
  const text = await req.text();
  if (text.length > 1_000_000) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function error(status: number, code: string, message: string): Response {
  return json(status, { type: 'error', code, message });
}

function cors(response: Response, origin: string | null, allowed: boolean): Response {
  const headers = new Headers(response.headers);
  headers.set('vary', 'origin');
  if (allowed && origin) {
    headers.set('access-control-allow-origin', origin);
    headers.set('access-control-allow-headers', 'Authorization, Content-Type');
    headers.set('access-control-allow-methods', 'GET, POST, OPTIONS');
    headers.set('access-control-expose-headers', 'Content-Type, X-Sample-Rate');
  }
  return new Response(response.body, { status: response.status, headers });
}
