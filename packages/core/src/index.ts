/**
 * VoiceLayer core.
 * Action manifests, protocol types, hashing, redaction, and spoken-number helpers
 * shared by the server and the client. This package holds no secrets and no I/O.
 */
export { z } from 'zod';

export {
  REASON_CODES,
  isReasonCode,
  type ReasonCode,
  type Risk,
  type Executor,
  type ConfirmRequire,
  type ConfirmCard,
  type HandlerResult,
  type HandleMarker,
  type ExecGrant,
  type IntentStatus,
  type Intent,
  type ExecuteCall,
  type AuditEvent,
  type FormSnapshot,
  type TurnStep,
  type SessionResponse,
  type AppDescriptor,
} from './protocol.js';

export {
  type ActionDefinition,
  type ActionManifest,
  handle,
  handleKindOf,
  handleMarker,
  confirmationFor,
  defineActions,
} from './actions.js';

export { canonicalJson, argsHash, timingSafeEqualString } from './hash.js';
export { redactText } from './redact.js';
export { type FieldPolicyTarget, isVoiceFillForbidden } from './fields.js';
export { type JsonValue, type JsonObject, toolInputJsonSchema } from './schema.js';
export {
  CHROME_LOCALES,
  CHROME_STRINGS,
  chromeStrings,
  type ChromeLocale,
  type ChromeStrings,
} from './i18n.js';
export { normalizeNumbers, NumberNormalizeError, type NumberMode } from './numbers.js';
