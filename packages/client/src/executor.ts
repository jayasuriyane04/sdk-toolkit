import {
  argsHash,
  confirmationFor,
  handleMarker,
  timingSafeEqualString,
  type ActionDefinition,
  type ConfirmCard,
  type ExecuteCall,
  type HandlerResult,
  type HandleMarker,
} from '@voicelayer/core';

/** Context passed to a client handler. `handle` returns a marker, not a public handle. */
export interface ClientContext {
  handle(kind: string, realId: string, label?: string): HandleMarker;
}

/** A client handler. Confirmed actions may supply a card builder. */
export type ClientHandler =
  | ((args: unknown, ctx: ClientContext) => Promise<HandlerResult> | HandlerResult)
  | {
      confirm?: (args: unknown, ctx: ClientContext) => Promise<ConfirmCard> | ConfirmCard;
      run: (args: unknown, ctx: ClientContext) => Promise<HandlerResult> | HandlerResult;
    };

/** Result of one client call. `ui` stays in the browser. */
export interface ExecutionOutcome {
  ok: boolean;
  model?: HandlerResult['model'];
  error?: string;
  ui?: unknown;
}

/**
 * A write whose confirmation is not `none`, and every sensitive action, need a grant.
 * Reads and confirmation-`none` writes do not.
 */
export function grantRequired(action: ActionDefinition): boolean {
  if (action.risk === 'sensitive') return true;
  if (action.risk === 'read') return false;
  return confirmationFor(action.risk, action.confirm) !== 'none';
}

/** Builds the handler context. The marker is substituted on the server. */
export function createClientContext(): ClientContext {
  return {
    handle(kind: string, realId: string, label?: string) {
      return label === undefined ? handleMarker(kind, realId) : handleMarker(kind, realId, label);
    },
  };
}

/**
 * Runs one client-executor call.
 * A required grant must be present and its `argsHash` must equal the canonical hash
 * of the args about to be passed in. The signature is not checked here.
 * The handler is not called when the check fails.
 */
export async function executeVoiceCall(
  call: ExecuteCall,
  action: ActionDefinition | undefined,
  handler: ClientHandler | undefined,
  ctx: ClientContext,
): Promise<ExecutionOutcome> {
  const run = runnable(handler);
  if (!action || action.executor !== 'client' || !run) {
    return { ok: false, error: 'UNKNOWN_ACTION' };
  }
  if (grantRequired(action)) {
    const expected = argsHash(call.args);
    if (!call.grant) return { ok: false, error: 'GRANT_INVALID' };
    if (!timingSafeEqualString(call.grant.argsHash, expected)) return { ok: false, error: 'ARGS_MISMATCH' };
  }
  try {
    const result = await run(call.args, ctx);
    const outcome: ExecutionOutcome = { ok: true };
    if (result.model !== undefined) outcome.model = result.model;
    if (result.ui !== undefined) outcome.ui = result.ui;
    return outcome;
  } catch {
    return { ok: false, error: 'failed' };
  }
}

/**
 * Card for a confirm step. Client-executed actions use the handler card builder.
 * A thrown builder falls back to a title with no rows, so raw args are not rendered.
 */
export async function cardForConfirm(
  action: ActionDefinition | undefined,
  handler: ClientHandler | undefined,
  args: unknown,
  fallback: ConfirmCard | undefined,
  ctx: ClientContext,
): Promise<ConfirmCard> {
  const confirm = typeof handler === 'function' ? undefined : handler?.confirm;
  if (action?.executor === 'client' && confirm) {
    try {
      return await confirm(args, ctx);
    } catch {
      return { title: fallback?.title ?? 'Confirm', rows: [] };
    }
  }
  return fallback ?? { title: 'Confirm', rows: [] };
}

function runnable(
  handler: ClientHandler | undefined,
): ((args: unknown, ctx: ClientContext) => Promise<HandlerResult> | HandlerResult) | undefined {
  if (typeof handler === 'function') return handler;
  if (handler && typeof handler.run === 'function') return handler.run;
  return undefined;
}
