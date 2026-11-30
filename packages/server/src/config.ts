import type {
  ActionDefinition,
  ActionManifest,
  AppDescriptor,
  ConfirmCard,
  HandlerResult,
  HandleMarker,
} from '@voicelayer/core';
import type { ZodType } from 'zod';
import type { LLMAdapter } from './llm.js';
import type { SessionStore } from './session.js';

/** User returned by `authenticate`. A null result is a 401. */
export interface VoiceUser {
  userId: string;
}

/** Context passed to a server handler. `handle` does not mint the public handle. */
export interface ServerHandlerContext {
  user: VoiceUser;
  /** `intentId` after confirmation, otherwise the model `callId`. */
  idempotencyKey: string;
  /** Returns a marker the server replaces before the model sees the result. */
  handle(kind: string, realId: string, label?: string): HandleMarker;
}

type ArgsOf<T extends ActionDefinition> = T['input'] extends ZodType<infer Out> ? Out : unknown;

/** A server-side handler. Read actions may be a function. Confirmed actions may include `confirm`. */
export type ServerHandlerFor<T extends ActionDefinition> =
  | ((args: ArgsOf<T>, ctx: ServerHandlerContext) => Promise<HandlerResult> | HandlerResult)
  | {
      confirm?: (args: ArgsOf<T>, ctx: ServerHandlerContext) => Promise<ConfirmCard> | ConfirmCard;
      run: (args: ArgsOf<T>, ctx: ServerHandlerContext) => Promise<HandlerResult> | HandlerResult;
    };

/** Limits enforced per session. Omitted fields use the defaults. */
export interface VoiceLimits {
  sensitivePerSession: number;
  turnsPerMinute: number;
  maxToolStepsPerTurn: number;
}

/** Configuration for {@link createVoiceServer}. */
export interface VoiceServerConfig<M extends ActionManifest = ActionManifest> {
  actions: M;
  app: AppDescriptor;
  /** Runs only on `POST /session`. Return null to reject the caller. */
  authenticate: (req: Request) => Promise<VoiceUser | null> | VoiceUser | null;
  serverHandlers?: { [K in keyof M]?: ServerHandlerFor<M[K]> };
  limits?: Partial<VoiceLimits>;
  /** Origins allowed to call the handler and to be bound into the session token. */
  allowedOrigins: readonly string[];
  /** Test or host clock in milliseconds. Defaults to `Date.now`. */
  clock?: () => number;
  /** Model adapter. When omitted, a configured `SARVAM_API_KEY` selects the Sarvam adapter. */
  llm?: LLMAdapter;
  /** Anthropic request options. Fast mode is off unless `speed` is `fast`. */
  anthropic?: { speed?: 'fast' };
  /** Session persistence. Defaults to the in-memory store. */
  store?: SessionStore;
  /** Outbound fetch for Wispr token minting. Tests pass a fake. Defaults to global `fetch`. */
  wisprFetch?: typeof fetch;
  /** Outbound fetch for Sarvam speech-to-text. Tests pass a fake. Defaults to global `fetch`. */
  sttFetch?: typeof fetch;
  /** Outbound fetch for Sarvam text-to-speech. Tests pass a fake. Defaults to global `fetch`. */
  ttsFetch?: typeof fetch;
}

/** Normalized handler used inside the loop. */
export interface NormalizedHandler {
  confirm?: (args: unknown, ctx: ServerHandlerContext) => Promise<ConfirmCard> | ConfirmCard;
  run: (args: unknown, ctx: ServerHandlerContext) => Promise<HandlerResult> | HandlerResult;
}

/** Reads either handler shape without widening the public config type. */
export function normalizeHandler(handler: unknown): NormalizedHandler | undefined {
  if (typeof handler === 'function') {
    return { run: handler as NormalizedHandler['run'] };
  }
  if (!handler || typeof handler !== 'object' || !('run' in handler) || typeof handler.run !== 'function') {
    return undefined;
  }
  const normalized: NormalizedHandler = { run: handler.run as NormalizedHandler['run'] };
  if ('confirm' in handler && typeof handler.confirm === 'function') {
    normalized.confirm = handler.confirm as NonNullable<NormalizedHandler['confirm']>;
  }
  return normalized;
}

export const DEFAULT_LIMITS: VoiceLimits = {
  sensitivePerSession: 2,
  turnsPerMinute: 20,
  maxToolStepsPerTurn: 6,
};
