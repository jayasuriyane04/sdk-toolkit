import type { AuditEvent, FormSnapshot, SessionResponse, TurnStep } from '@voicelayer/core';
import { DEFAULT_LIMITS, type VoiceServerConfig } from './config.js';
import { loadVoiceSecret } from './secret.js';
import { acceptResults, beginTurn, confirmIntent, type LoopDeps } from './loop.js';
import { buildSystemPrompt, toolsFromManifest } from './llm.js';
import { mergeActions } from './builtin.js';
import { createSessionId, issueSessionToken, MemorySessionStore, readSessionToken, SESSION_TTL_MS, type SessionData, type SessionStore } from './session.js';
import { AnthropicAdapter } from './anthropic.js';
import { consoleAuditSink } from './audit.js';
import { mintWisprToken } from './wispr.js';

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
    ...(config.llm
      ? { llm: config.llm }
      : process.env['ANTHROPIC_API_KEY']
        ? {
            llm: new AnthropicAdapter({
              ...(config.anthropic?.speed === 'fast' ? { speed: 'fast' as const } : {}),
            }),
          }
        : {}),
  };
  return {
    store,
    handler: (req) => handle(req, { config, secret, now, store, deps, wisprFetch: config.wisprFetch ?? fetch }),
  };
}

interface Runtime {
  config: VoiceServerConfig;
  secret: string;
  now: () => number;
  store: SessionStore;
  deps: LoopDeps;
  wisprFetch: typeof fetch;
}

async function handle(req: Request, runtime: Runtime): Promise<Response> {
  const origin = req.headers.get('origin');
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
      llm: Boolean(process.env['ANTHROPIC_API_KEY']),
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
  }
  return new Response(response.body, { status: response.status, headers });
}
