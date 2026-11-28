/**
 * Closed set of policy and protocol failure codes.
 * Handlers must not run when one of these is returned for a call.
 */
export const REASON_CODES = [
  'UNKNOWN_ACTION',
  'SCHEMA_INVALID',
  'OUT_OF_SCOPE',
  'UNKNOWN_HANDLE',
  'HANDLE_KIND_MISMATCH',
  'LIMIT_EXCEEDED',
  'CONFIRM_REQUIRED',
  'INTENT_EXPIRED',
  'INTENT_REJECTED',
  'ARGS_MISMATCH',
  'GRANT_INVALID',
  'GRANT_REUSED',
  'UNSOLICITED_RESULT',
  'FORM_UNKNOWN',
  'FORM_FIELD_FORBIDDEN',
  'FORM_FIELD_INVALID',
  'KEY_NOT_SET',
] as const;

/** A reason code the policy engine or HTTP layer can return. */
export type ReasonCode = (typeof REASON_CODES)[number];

/**
 * Returns whether `value` is a known reason code.
 */
export function isReasonCode(value: string): value is ReasonCode {
  return (REASON_CODES as readonly string[]).includes(value);
}

/** How an action may affect the user's data. */
export type Risk = 'read' | 'write' | 'sensitive';

/** Who runs the action after policy allows it. */
export type Executor = 'client' | 'server';

/** How the user must agree before a call runs. */
export type ConfirmRequire = 'none' | 'voice' | 'tap';

/**
 * Text shown on the SDK confirmation card.
 * Rows are plain text. Callers must not pass HTML.
 */
export interface ConfirmCard {
  /** Short title for the card. */
  title: string;
  /** Label and value pairs, rendered as text nodes. */
  rows: Array<[label: string, value: string]>;
}

/**
 * What a handler returns after it runs.
 * `model` is the only part that may enter model history, and only after redaction.
 */
export interface HandlerResult {
  /** Minimum facts for the model, after server-side redaction and handle substitution. */
  model?: Record<string, unknown> | readonly Record<string, unknown>[];
  /** Full payload for the app UI. Never sent to the server or the model from the client. */
  ui?: unknown;
}

/**
 * Marker the app returns instead of a real id.
 * The server replaces it with an opaque handle before the model sees it.
 */
export interface HandleMarker {
  /** Server-only substitution payload. The model must never receive `id`. */
  $vlHandle: {
    kind: string;
    id: string;
    label?: string;
  };
}

/**
 * Single-use authorization produced only after the user approves an intent.
 * The signature is verified on the server. The client checks presence and `argsHash` only.
 */
export interface ExecGrant {
  intentId: string;
  argsHash: string;
  sig: string;
}

/** Lifecycle of a confirmation intent. */
export type IntentStatus = 'pending' | 'approved' | 'rejected' | 'consumed' | 'expired';

/**
 * Server-side record of a call waiting for, or finished with, user confirmation.
 * `args` are resolved real ids and must not be sent to the model.
 */
export interface Intent {
  intentId: string;
  sessionId: string;
  action: string;
  args: unknown;
  argsHash: string;
  nonce: string;
  expiresAt: number;
  require: 'tap' | 'voice';
  status: IntentStatus;
}

/** One client-side call inside an `execute` step. `args` are resolved real ids. */
export interface ExecuteCall {
  callId: string;
  action: string;
  args: unknown;
  grant?: ExecGrant;
}

/** Structured audit event. Must not contain raw transcripts, raw real ids, or contact data. */
export interface AuditEvent {
  ts: number;
  sessionId: string;
  type: 'turn' | 'proposal' | 'policy' | 'intent' | 'grant' | 'result' | 'error';
  reason?: string;
  action?: string;
  callId?: string;
  intentId?: string;
  redactedText?: string;
  textHash?: string;
  latencyMs?: {
    stt?: number;
    llm?: number;
    action?: number;
  };
}

/** Field structure for one form. Values are intentionally absent. */
export interface FormSnapshot {
  form: string;
  fields: Array<{
    key: string;
    label: string;
    type: string;
    required: boolean;
    filled: boolean;
    valid: boolean;
    options?: Array<{ value: string; text: string }>;
    /** Set when this control is focused. */
    active?: boolean;
    /** `numeric-amount` selects amount normalization for this turn. */
    inputMode?: string;
  }>;
}

/** Result of one step in the voice turn loop. */
export type TurnStep =
  | {
      type: 'execute';
      turnId: string;
      calls: ExecuteCall[];
      ui?: unknown[];
    }
  | {
      type: 'confirm';
      turnId: string;
      intent: {
        intentId: string;
        action: string;
        args: unknown;
        expiresAt: number;
        require: 'tap' | 'voice';
        card?: ConfirmCard;
      };
      ui?: unknown[];
    }
  | { type: 'reply'; turnId: string; text: string; lang: string; ui?: unknown[] }
  | { type: 'error'; code: string; message: string };

/** Body of `POST /session` after a successful `authenticate`. */
export interface SessionResponse {
  sessionToken: string;
  expiresAt: number;
  capabilities: { llm: boolean; wispr: boolean };
  app: { name: string; vocabulary: readonly string[] };
}

/** Public description of the host app. The client receives name and vocabulary only. */
export interface AppDescriptor {
  name: string;
  description: string;
  vocabulary: readonly string[];
}
