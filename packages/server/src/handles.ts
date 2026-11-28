import { redactText, type HandleMarker } from '@voicelayer/core';
import type { ZodType } from 'zod';
import { randomHandleSuffix } from './crypto.js';
import type { SessionData, StoredHandle } from './session.js';

const HANDLE_SHAPE = /^h_[a-z][a-z0-9_]{0,31}_[a-z0-9]{10}$/;

type ZodLike = ZodType;

/**
 * Mints a stable public handle for a real id and stores it on the session.
 * The same kind and real id always return the same handle inside one session.
 */
export function mintHandle(session: SessionData, kind: string, realId: string, label?: string): string {
  const stableKey = `${kind}\u0000${realId}`;
  const existing = session.handleByReal[stableKey];
  if (existing) return existing;
  let publicHandle: string;
  do {
    publicHandle = `h_${kind}_${randomHandleSuffix()}`;
  } while (session.handles[publicHandle]);
  const stored: StoredHandle = { kind, realId };
  if (label !== undefined) stored.label = label;
  session.handles[publicHandle] = stored;
  session.handleByReal[stableKey] = publicHandle;
  return publicHandle;
}

/**
 * Replaces handle markers in a model payload, then redacts the result.
 * Real ids are removed. UI payloads must not be passed through this function.
 */
export function prepareModelPayload(session: SessionData, value: unknown): unknown {
  return redactValue(substitute(session, value));
}

function substitute(session: SessionData, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => substitute(session, entry));
  if (!isRecord(value)) return value;
  if (isMarker(value)) {
    return mintHandle(session, value.$vlHandle.kind, value.$vlHandle.id, value.$vlHandle.label);
  }
  const next: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const child = value[key];
    if (isMarker(child)) {
      const label = child.$vlHandle.label;
      next[key] = mintHandle(session, child.$vlHandle.kind, child.$vlHandle.id, label);
      if (label !== undefined && next[`${key}_label`] === undefined) next[`${key}_label`] = label;
      continue;
    }
    next[key] = substitute(session, child);
  }
  return next;
}

function redactValue(value: unknown): unknown {
  if (typeof value === 'string') return redactText(value);
  if (typeof value === 'number' && Number.isFinite(value) && integerDigits(value) >= 8) return '[redacted]';
  if (Array.isArray(value)) return value.map((entry) => redactValue(entry));
  if (!isRecord(value)) return value;
  const next: Record<string, unknown> = {};
  for (const key of Object.keys(value)) next[key] = redactValue(value[key]);
  return next;
}

function integerDigits(value: number): number {
  if (!Number.isInteger(value)) return 0;
  return String(Math.abs(value)).length;
}

function isMarker(value: unknown): value is HandleMarker {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== '$vlHandle') return false;
  const inner = value['$vlHandle'];
  if (!isRecord(inner)) return false;
  return typeof inner['kind'] === 'string' && typeof inner['id'] === 'string';
}

const SPOKEN_KIND = 'spoken_number';
const SPOKEN_HANDLE = /h_spoken_number_[a-z0-9]{10}/g;

/**
 * Replaces each run of 6 or more digits with a stable `spoken_number` handle and a label.
 * The label uses an index such as `‹N1›` and does not repeat the digit run.
 */
export function bindSpokenNumbers(session: SessionData, text: string): string {
  return text.replace(/\d{6,}/g, (digits) => {
    const existing = session.handleByReal[`${SPOKEN_KIND}\u0000${digits}`];
    if (existing) return `${existing} ${session.handles[existing]?.label ?? ''}`.trim();
    const index = Object.values(session.handles).filter((handle) => handle.kind === SPOKEN_KIND).length + 1;
    const label = `‹N${index}›`;
    const handle = mintHandle(session, SPOKEN_KIND, digits, label);
    return `${handle} ${label}`;
  });
}

/**
 * Resolves `spoken_number` handles inside strings to the original digit run.
 * Other handle kinds stay for schema resolution.
 */
export function resolveSpokenNumberHandles(session: SessionData, value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(SPOKEN_HANDLE, (token) => {
      const stored = session.handles[token];
      return stored?.kind === SPOKEN_KIND ? stored.realId : token;
    });
  }
  if (Array.isArray(value)) return value.map((entry) => resolveSpokenNumberHandles(session, entry));
  if (!isRecord(value)) return value;
  const next: Record<string, unknown> = {};
  for (const key of Object.keys(value)) next[key] = resolveSpokenNumberHandles(session, value[key]);
  return next;
}

/**
 * Resolves handle strings to real ids.
 * A value that is not handle-shaped is left for schema validation to reject.
 */
export function resolveHandles(
  schema: ZodLike,
  value: unknown,
  session: SessionData,
): { ok: true; value: unknown } | { ok: false; reason: 'UNKNOWN_HANDLE' | 'HANDLE_KIND_MISMATCH' | 'SCHEMA_INVALID' } {
  const current = unwrap(schema);
  const kind = handleKind(current);
  if (kind) {
    if (typeof value !== 'string' || !HANDLE_SHAPE.test(value)) {
      return { ok: false, reason: 'SCHEMA_INVALID' };
    }
    const stored = session.handles[value];
    if (!stored) return { ok: false, reason: 'UNKNOWN_HANDLE' };
    if (stored.kind !== kind) return { ok: false, reason: 'HANDLE_KIND_MISMATCH' };
    return { ok: true, value: stored.realId };
  }
  if (current.type === 'object' && isRecord(value)) {
    const shape = objectShape(current);
    const next: Record<string, unknown> = {};
    for (const key of Object.keys(shape)) {
      if (!(key in value)) continue;
      const child = shape[key];
      if (!child) return { ok: false, reason: 'SCHEMA_INVALID' };
      const resolved = resolveHandles(child, value[key], session);
      if (!resolved.ok) return resolved;
      next[key] = resolved.value;
    }
    return { ok: true, value: next };
  }
  if (current.type === 'array' && Array.isArray(value)) {
    const element = (current.def as { element?: ZodLike }).element;
    if (!element) return { ok: false, reason: 'SCHEMA_INVALID' };
    const next: unknown[] = [];
    for (const entry of value) {
      const resolved = resolveHandles(element, entry, session);
      if (!resolved.ok) return resolved;
      next.push(resolved.value);
    }
    return { ok: true, value: next };
  }
  if (current.type === 'union') {
    const options = (current.def as { options?: ZodLike[] }).options ?? [];
    for (const option of options) {
      if (option.safeParse(value).success) return resolveHandles(option, value, session);
    }
    return { ok: false, reason: 'SCHEMA_INVALID' };
  }
  return { ok: true, value };
}

/** True when an object contains keys the schema does not declare. */
export function hasUnknownKeys(schema: ZodLike, value: unknown): boolean {
  const current = unwrap(schema);
  if (current.type === 'object' && isRecord(value)) {
    const shape = objectShape(current);
    for (const key of Object.keys(value)) {
      const child = shape[key];
      if (!child) return true;
      if (hasUnknownKeys(child, value[key])) return true;
    }
    return false;
  }
  if (current.type === 'array' && Array.isArray(value)) {
    const element = (current.def as { element?: ZodLike }).element;
    if (!element) return false;
    return value.some((entry) => hasUnknownKeys(element, entry));
  }
  return false;
}

function handleKind(schema: ZodLike): string | undefined {
  const kind = schema.meta()?.['x-vl-handle'];
  return typeof kind === 'string' ? kind : undefined;
}

function unwrap(schema: ZodLike): ZodLike {
  let current = schema;
  while (
    current.type === 'optional' ||
    current.type === 'nullable' ||
    current.type === 'default' ||
    current.type === 'prefault' ||
    current.type === 'nonoptional' ||
    current.type === 'readonly'
  ) {
    const inner = (current.def as { innerType?: ZodLike }).innerType;
    if (!inner) break;
    current = inner;
  }
  return current;
}

function objectShape(schema: ZodLike): Record<string, ZodLike> {
  return (schema.def as { shape?: Record<string, ZodLike> }).shape ?? {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}
