import {
  argsHash,
  handleMarker,
  normalizeNumbers,
  NumberNormalizeError,
  redactText,
  type ActionManifest,
  type ConfirmCard,
  type Intent,
  type FormSnapshot,
  type ReasonCode,
  type TurnStep,
} from '@voicelayer/core';
import { pushAudit } from './audit.js';
import type { AuditSink } from './audit.js';
import { normalizeHandler, type ServerHandlerContext, type VoiceLimits, type VoiceUser } from './config.js';
import { randomId, safeEqual, signGrant } from './crypto.js';
import { bindSpokenNumbers, prepareModelPayload } from './handles.js';
import { replyText, ModelRateLimitError, type LLMAdapter, type LLMContentBlock, type LLMResponse } from './llm.js';
import { ModelAuthError } from './sarvam.js';
import { decideCall, minimizeForms } from './policy.js';
import type { OpenTurn, PendingToolCall, SessionData } from './session.js';

const INTENT_TTL_MS = 60_000;
const MAX_TRANSCRIPT = 20_000;
const MAX_TOOL_TEXT = 20_000;

/** Shared dependencies for one server instance. */
export interface LoopDeps {
  actions: ActionManifest;
  handlers: Record<string, unknown>;
  llm?: LLMAdapter;
  secret: string;
  limits: VoiceLimits;
  now: () => number;
  sink: AuditSink;
  system: string;
  tools: import('./llm.js').LLMTool[];
}

interface TurnInput {
  transcript: string;
  detectedLanguage: string;
  scope: string;
  forms: FormSnapshot[];
}

/** Starts a turn from a transcript. Continuations use {@link acceptResults} and {@link confirmIntent}. */
export async function beginTurn(session: SessionData, deps: LoopDeps, input: TurnInput): Promise<TurnStep> {
  if (session.openTurn) return errorStep('TURN_OPEN', 'Finish the current turn before starting another.');
  if (input.transcript.length > MAX_TRANSCRIPT) {
    return errorStep('SCHEMA_INVALID', 'Transcript is too long.');
  }
  const now = deps.now();
  const recent = session.turnTimestamps.filter((stamp) => stamp > now - 60_000);
  session.turnTimestamps = recent;
  if (recent.length >= deps.limits.turnsPerMinute) {
    audit(session, deps, { type: 'error', reason: 'LIMIT_EXCEEDED' });
    return errorStep('LIMIT_EXCEEDED', 'Too many turns. Please wait.');
  }
  session.turnTimestamps.push(now);
  session.turnToolSteps = 0;
  const redacted = redactText(bindSpokenNumbers(session, normalizeTranscript(input.transcript, input.forms)));
  audit(session, deps, { type: 'turn', redactedText: redacted, textHash: argsHash(input.transcript) });
  session.messages.push({ role: 'user', content: redacted });
  session.messages.push({
    role: 'system',
    content: redactText(
      JSON.stringify({
        scope: input.scope,
        language: input.detectedLanguage,
        forms: minimizeForms(input.forms),
      }),
    ),
  });
  return runModel(session, deps, {
    scope: input.scope,
    detectedLanguage: input.detectedLanguage,
    forms: input.forms,
  });
}

/** Applies client handler results for calls this turn dispatched. */
export async function acceptResults(
  session: SessionData,
  deps: LoopDeps,
  body: { turnId?: unknown; results?: unknown },
): Promise<TurnStep> {
  const turn = session.openTurn;
  if (!turn || body.turnId !== turn.turnId) {
    audit(session, deps, { type: 'error', reason: 'UNSOLICITED_RESULT' });
    return errorStep('UNSOLICITED_RESULT', 'That result was not requested.');
  }
  if (!Array.isArray(body.results)) return errorStep('SCHEMA_INVALID', 'Results must be a list.');
  for (const entry of body.results) {
    if (entry && typeof entry === 'object' && 'ui' in entry) {
      return errorStep('SCHEMA_INVALID', 'Results must not include ui.');
    }
  }
  const awaiting = new Set(turn.awaiting);
  const rows = body.results.filter((entry): entry is ResultRow => isResultRow(entry));
  if (rows.length !== body.results.length) return errorStep('SCHEMA_INVALID', 'A result is missing a call id.');
  const unknown = rows.filter((row) => !awaiting.has(row.callId));
  for (const row of unknown) {
    audit(session, deps, { type: 'error', reason: 'UNSOLICITED_RESULT', callId: row.callId });
  }
  if (unknown.length === rows.length || rows.length === 0) {
    return errorStep('UNSOLICITED_RESULT', 'That result was not requested.');
  }
  if (turn.awaiting.some((callId) => !rows.some((row) => row.callId === callId))) {
    return errorStep('SCHEMA_INVALID', 'Results must cover every requested call.');
  }
  for (const row of rows) {
    if (!awaiting.has(row.callId)) continue;
    const call = turn.calls.find((item) => item.callId === row.callId);
    if (!call) continue;
    const payload = row.ok ? (row.model ?? null) : { error: redactText(row.error ?? 'failed') };
    call.done = true;
    call.isError = !row.ok;
    call.modelText = cap(JSON.stringify(prepareModelPayload(session, payload)));
    audit(session, deps, { type: 'result', action: call.name, callId: call.callId });
  }
  turn.awaiting = [];
  const settled = rows.filter((row) => awaiting.has(row.callId));
  const lastIndex = settled.reduce((max, row) => {
    const index = turn.calls.findIndex((call) => call.callId === row.callId);
    return Math.max(max, index);
  }, turn.cursor - 1);
  turn.cursor = lastIndex + 1;
  return advance(session, deps);
}

/** Approves or rejects a pending intent. Execution uses the stored arguments. */
export async function confirmIntent(
  session: SessionData,
  deps: LoopDeps,
  body: { intentId?: unknown; decision?: unknown },
): Promise<TurnStep> {
  if (typeof body.intentId !== 'string' || (body.decision !== 'approve' && body.decision !== 'reject')) {
    return errorStep('SCHEMA_INVALID', 'Confirmation is missing a decision.');
  }
  const intent = session.intents[body.intentId];
  if (!intent || intent.sessionId !== session.sessionId) {
    return errorStep('GRANT_INVALID', 'That confirmation is not valid.');
  }
  if (intent.status === 'consumed') return reused(session, deps, intent);
  if (intent.status === 'rejected') return errorStep('INTENT_REJECTED', 'That confirmation was rejected.');
  if (intent.status === 'expired' || deps.now() > intent.expiresAt) {
    intent.status = 'expired';
    audit(session, deps, { type: 'intent', reason: 'INTENT_EXPIRED', intentId: intent.intentId, action: intent.action });
    return errorStep('INTENT_EXPIRED', 'That confirmation expired.');
  }
  if (intent.status !== 'pending') return errorStep('GRANT_INVALID', 'That confirmation is not valid.');
  const turn = session.openTurn;
  const call = turn?.calls.find((item) => item.intentId === intent.intentId);
  if (!turn || !call) return errorStep('GRANT_INVALID', 'That confirmation is not valid.');

  if (body.decision === 'reject') {
    intent.status = 'rejected';
    call.done = true;
    call.isError = true;
    call.modelText = JSON.stringify({ reason: 'INTENT_REJECTED' });
    turn.cursor += 1;
    skipRest(turn);
    audit(session, deps, { type: 'intent', reason: 'INTENT_REJECTED', intentId: intent.intentId, action: intent.action });
    return advance(session, deps);
  }

  if (!safeEqual(argsHash(intent.args), intent.argsHash)) {
    audit(session, deps, { type: 'grant', reason: 'ARGS_MISMATCH', intentId: intent.intentId, action: intent.action });
    return errorStep('ARGS_MISMATCH', 'The confirmed arguments do not match.');
  }
  const grant = {
    intentId: intent.intentId,
    argsHash: intent.argsHash,
    sig: signGrant(deps.secret, session.sessionId, intent.intentId, intent.action, intent.argsHash),
  };
  if (!safeEqual(grant.sig, signGrant(deps.secret, session.sessionId, intent.intentId, intent.action, intent.argsHash))) {
    return errorStep('GRANT_INVALID', 'That confirmation is not valid.');
  }
  intent.status = 'consumed';
  audit(session, deps, { type: 'grant', intentId: intent.intentId, action: intent.action, callId: call.callId });

  const action = deps.actions[intent.action];
  if (!action) return errorStep('UNKNOWN_ACTION', 'That action is not available.');
  if (action.executor === 'client') {
    turn.awaiting = [call.callId];
    return {
      type: 'execute',
      turnId: turn.turnId,
      calls: [{ callId: call.callId, action: intent.action, args: intent.args, grant }],
      ...uiField(turn),
    };
  }
  await runServerHandler(session, deps, turn, call, intent.args, intent.intentId);
  turn.cursor += 1;
  skipRest(turn);
  return advance(session, deps);
}

async function completeModel(deps: LoopDeps, session: SessionData): Promise<LLMResponse> {
  if (!deps.llm) throw new Error('missing model');
  const request = { system: deps.system, tools: deps.tools, messages: session.messages };
  try {
    return await deps.llm.complete(request);
  } catch (error) {
    if (error instanceof ModelRateLimitError || error instanceof ModelAuthError) throw error;
    return await deps.llm.complete(request);
  }
}

async function runModel(
  session: SessionData,
  deps: LoopDeps,
  context: { scope: string; detectedLanguage: string; forms: FormSnapshot[] },
): Promise<TurnStep> {
  if (!deps.llm) return errorStep('KEY_NOT_SET', 'SARVAM_API_KEY not set');
  let response: LLMResponse;
  try {
    response = await completeModel(deps, session);
  } catch (error) {
    if (error instanceof ModelRateLimitError) {
      audit(session, deps, { type: 'error', reason: 'RATE_LIMIT' });
      return errorStep('RATE_LIMIT', 'The assistant is busy. Please try again in a moment.');
    }
    if (error instanceof ModelAuthError) {
      audit(session, deps, { type: 'error', reason: 'KEY_NOT_SET' });
      return errorStep('KEY_NOT_SET', 'The Sarvam API key was rejected.');
    }
    audit(session, deps, { type: 'error', reason: 'MODEL_UNAVAILABLE' });
    return errorStep('MODEL_UNAVAILABLE', 'The assistant is unavailable. Please try again.');
  }
  session.messages.push({ role: 'assistant', content: response.content });
  if (response.stopReason === 'refusal') {
    return { type: 'reply', turnId: freshTurnId(session), text: replyText(response), lang: context.detectedLanguage };
  }
  if (response.stopReason === 'max_tokens') {
    return errorStep('MODEL_LIMIT', 'The assistant could not finish. Please try again.');
  }
  const toolCalls = response.content.filter((block): block is Extract<LLMContentBlock, { type: 'tool_use' }> => block.type === 'tool_use');
  if (response.stopReason !== 'tool_use' || toolCalls.length === 0) {
    return {
      type: 'reply',
      turnId: freshTurnId(session),
      text: replyText(response),
      lang: context.detectedLanguage,
      ...uiFromSession(session),
    };
  }
  session.openTurn = {
    turnId: randomId('turn'),
    scope: context.scope,
    detectedLanguage: context.detectedLanguage,
    forms: context.forms,
    calls: toolCalls.map((block) => ({ callId: block.id, name: block.name, input: block.input, done: false })),
    cursor: 0,
    awaiting: [],
    ui: session.openTurn?.ui ?? [],
    toolSteps: session.turnToolSteps,
  };
  return advance(session, deps);
}

async function advance(session: SessionData, deps: LoopDeps): Promise<TurnStep> {
  const turn = session.openTurn;
  if (!turn) return errorStep('TURN_OPEN', 'There is no open turn.');
  while (turn.cursor < turn.calls.length) {
    if (turn.skipAfter !== undefined && turn.cursor > turn.skipAfter) {
      skipRest(turn);
      break;
    }
    const call = turn.calls[turn.cursor];
    if (!call) break;
    if (call.done) {
      turn.cursor += 1;
      continue;
    }
    if (call.intentId) {
      const intent = session.intents[call.intentId];
      if (intent?.status === 'pending') return confirmStep(session, deps, turn, call, intent);
      if (intent?.status === 'consumed') {
        return errorStep('GRANT_REUSED', 'That confirmation was already used.');
      }
    }
    const stepIndex = turn.toolSteps;
    turn.toolSteps += 1;
    const decision = decideCall({
      actions: deps.actions,
      session,
      name: call.name,
      args: call.input,
      scope: turn.scope,
      forms: turn.forms,
      toolSteps: stepIndex,
      limits: deps.limits,
    });
    const reason = decision.type === 'block' ? decision.reason : decision.type === 'confirm' ? 'CONFIRM_REQUIRED' : undefined;
    audit(session, deps, { type: 'policy', action: call.name, callId: call.callId, ...(reason ? { reason } : {}) });
    if (decision.type === 'block') {
      call.done = true;
      call.isError = true;
      call.modelText = JSON.stringify({ reason: decision.reason });
      turn.cursor += 1;
      continue;
    }
    if (decision.type === 'confirm') {
      const intent = createIntent(session, deps, call, decision.args, decision.require);
      turn.skipAfter = turn.cursor;
      return confirmStep(session, deps, turn, call, intent);
    }
    const action = deps.actions[call.name];
    if (action?.executor === 'server') {
      await runServerHandler(session, deps, turn, call, decision.args, call.callId);
      turn.cursor += 1;
      continue;
    }
    turn.awaiting = [call.callId];
    return {
      type: 'execute',
      turnId: turn.turnId,
      calls: [{ callId: call.callId, action: call.name, args: decision.args }],
      ...uiField(turn),
    };
  }
  return finishTools(session, deps);
}

async function finishTools(session: SessionData, deps: LoopDeps): Promise<TurnStep> {
  const turn = session.openTurn;
  if (!turn) return errorStep('TURN_OPEN', 'There is no open turn.');
  session.turnToolSteps = turn.toolSteps;
  const content: LLMContentBlock[] = turn.calls.map((call) => {
    const block: LLMContentBlock = {
      type: 'tool_result',
      tool_use_id: call.callId,
      content: call.modelText ?? JSON.stringify({ reason: 'failed' }),
    };
    if (call.isError) block.is_error = true;
    return block;
  });
  session.messages.push({ role: 'user', content });
  const context = { scope: turn.scope, detectedLanguage: turn.detectedLanguage, forms: turn.forms };
  const ui = turn.ui.splice(0, turn.ui.length);
  const carried = ui.length > 0 ? ui : undefined;
  delete session.openTurn;
  const step = await runModel(session, deps, context);
  if (carried && (step.type === 'reply' || step.type === 'execute' || step.type === 'confirm')) {
    step.ui = [...(step.ui ?? []), ...carried];
  }
  return step;
}

async function runServerHandler(
  session: SessionData,
  deps: LoopDeps,
  turn: OpenTurn,
  call: PendingToolCall,
  args: unknown,
  idempotencyKey: string,
): Promise<void> {
  if (session.executedKeys[idempotencyKey]) {
    call.done = true;
    call.isError = true;
    call.modelText = JSON.stringify({ reason: 'GRANT_REUSED' });
    return;
  }
  session.executedKeys[idempotencyKey] = true;
  const handler = normalizeHandler(deps.handlers[call.name]);
  if (!handler) {
    call.done = true;
    call.isError = true;
    call.modelText = JSON.stringify({ reason: 'failed' });
    audit(session, deps, { type: 'error', action: call.name, callId: call.callId });
    return;
  }
  const ctx = handlerContext(session, idempotencyKey);
  try {
    const result = await handler.run(args, ctx);
    call.done = true;
    call.isError = false;
    call.modelText = cap(JSON.stringify({ ok: true, model: prepareModelPayload(session, result.model ?? null) }));
    if (result.ui !== undefined) turn.ui.push(result.ui);
    audit(session, deps, { type: 'result', action: call.name, callId: call.callId });
  } catch {
    call.done = true;
    call.isError = true;
    call.modelText = JSON.stringify({ reason: 'failed' });
    audit(session, deps, { type: 'error', action: call.name, callId: call.callId });
  }
}

function createIntent(
  session: SessionData,
  deps: LoopDeps,
  call: PendingToolCall,
  args: unknown,
  require: 'tap' | 'voice',
): Intent {
  if (call.intentId) {
    const existing = session.intents[call.intentId];
    if (existing) return existing;
  }
  const action = deps.actions[call.name];
  const intent: Intent = {
    intentId: randomId('int'),
    sessionId: session.sessionId,
    action: call.name,
    args,
    argsHash: argsHash(args),
    nonce: randomId('nonce'),
    expiresAt: deps.now() + INTENT_TTL_MS,
    require,
    status: 'pending',
  };
  session.intents[intent.intentId] = intent;
  call.intentId = intent.intentId;
  if (action?.risk === 'sensitive') session.sensitiveIntents += 1;
  audit(session, deps, { type: 'intent', reason: 'CONFIRM_REQUIRED', intentId: intent.intentId, action: call.name, callId: call.callId });
  return intent;
}

async function confirmStep(
  session: SessionData,
  deps: LoopDeps,
  turn: OpenTurn,
  call: PendingToolCall,
  intent: Intent,
): Promise<TurnStep> {
  const action = deps.actions[call.name];
  let card: ConfirmCard | undefined;
  if (action?.executor === 'server') {
    const handler = normalizeHandler(deps.handlers[call.name]);
    if (handler?.confirm) {
      try {
        card = await handler.confirm(intent.args, handlerContext(session, intent.intentId));
      } catch {
        card = { title: call.name, rows: [] };
      }
    }
  }
  return {
    type: 'confirm',
    turnId: turn.turnId,
    intent: {
      intentId: intent.intentId,
      action: intent.action,
      args: call.input,
      expiresAt: intent.expiresAt,
      require: intent.require,
      ...(card ? { card } : {}),
    },
    ...uiField(turn),
  };
}

function normalizeTranscript(text: string, forms: FormSnapshot[]): string {
  const amountField = forms.some((form) =>
    form.fields.some((field) => field.active === true && field.inputMode === 'numeric-amount'),
  );
  if (amountField) {
    try {
      return normalizeNumbers(text, 'amount');
    } catch (error) {
      if (!(error instanceof NumberNormalizeError)) throw error;
    }
  } else {
    try {
      return normalizeNumbers(text.trim(), 'amount');
    } catch (error) {
      if (!(error instanceof NumberNormalizeError)) throw error;
    }
  }
  return normalizeNumbers(text, 'digits');
}

function handlerContext(session: SessionData, idempotencyKey: string): ServerHandlerContext {
  const user: VoiceUser = { userId: session.userId };
  return {
    user,
    idempotencyKey,
    handle(kind, realId, label) {
      return handleMarker(kind, realId, label);
    },
  };
}

function skipRest(turn: OpenTurn): void {
  const start = turn.skipAfter === undefined ? turn.cursor : turn.skipAfter + 1;
  for (let index = start; index < turn.calls.length; index += 1) {
    const call = turn.calls[index];
    if (!call || call.done) continue;
    turn.toolSteps += 1;
    call.done = true;
    call.isError = true;
    call.modelText = JSON.stringify({ reason: 'skipped' });
  }
  turn.cursor = turn.calls.length;
}

function uiField(turn: OpenTurn): { ui: unknown[] } | Record<string, never> {
  if (turn.ui.length === 0) return {};
  return { ui: turn.ui.splice(0, turn.ui.length) };
}

function uiFromSession(session: SessionData): { ui: unknown[] } | Record<string, never> {
  const ui = session.openTurn?.ui;
  if (!ui || ui.length === 0) return {};
  return { ui: ui.splice(0, ui.length) };
}

function freshTurnId(session: SessionData): string {
  return session.openTurn?.turnId ?? randomId('turn');
}

function reused(session: SessionData, deps: LoopDeps, intent: Intent): TurnStep {
  audit(session, deps, { type: 'grant', reason: 'GRANT_REUSED', intentId: intent.intentId, action: intent.action });
  return errorStep('GRANT_REUSED', 'That confirmation was already used.');
}

function errorStep(code: ReasonCode | string, message: string): TurnStep {
  return { type: 'error', code, message };
}

function audit(
  session: SessionData,
  deps: LoopDeps,
  fields: {
    type: 'turn' | 'proposal' | 'policy' | 'intent' | 'grant' | 'result' | 'error';
    reason?: string;
    action?: string;
    callId?: string;
    intentId?: string;
    redactedText?: string;
    textHash?: string;
  },
): void {
  pushAudit(session.events, deps.sink, { ts: deps.now(), sessionId: session.sessionId, ...fields });
}

function cap(text: string): string {
  return text.length > MAX_TOOL_TEXT ? `${text.slice(0, MAX_TOOL_TEXT)}…` : text;
}

interface ResultRow {
  callId: string;
  ok: boolean;
  model?: unknown;
  error?: string;
}

function isResultRow(value: unknown): value is ResultRow {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return typeof row['callId'] === 'string' && typeof row['ok'] === 'boolean';
}
