import { z, type ZodType } from 'zod';
import type { ConfirmRequire, Executor, HandleMarker, Risk } from './protocol.js';

const KIND_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
const ACTION_NAME = /^[a-z][a-z0-9_]{0,63}$/;

/** One declared action. The server copy of this object is the source of truth. */
export interface ActionDefinition<TInput extends ZodType = ZodType> {
  /** Shown to the model as the tool description. */
  description: string;
  /** Risk tier. This decides the confirmation floor. */
  risk: Risk;
  /** Scopes that may propose this action. `*` matches every scope. */
  scopes: readonly string[];
  /** Where the handler runs after policy allows the call. */
  executor: Executor;
  /** Argument schema. Sensitive actions may only carry closed leaves. */
  input: TInput;
  /** Confirmation override. Invalid combinations are rejected at definition time. */
  confirm?: { require: ConfirmRequire };
  /**
   * Opts a non-sensitive action out of the sensitive leaf rule.
   * A sensitive action cannot set this.
   */
  allowFreeform?: { reason: string };
}

/** A map of action name to definition. */
export type ActionManifest = Record<string, ActionDefinition>;

/**
 * Declares an opaque handle argument.
 * `kind` is a lowercase identifier. The public value matches `h_<kind>_<10 lowercase alphanumeric>`.
 */
export function handle(kind: string): z.ZodString {
  if (!KIND_PATTERN.test(kind)) {
    throw new Error(`Invalid handle kind: ${kind}`);
  }
  return z.string().regex(new RegExp(`^h_${kind}_[a-z0-9]{10}$`)).meta({ 'x-vl-handle': kind });
}

/**
 * Reads the handle kind stored on a schema, unwrapping optional and nullable layers.
 * Returns undefined when the schema is not a handle.
 */
export function handleKindOf(schema: ZodType): string | undefined {
  const current = unwrap(schema);
  const kind = current.meta()?.['x-vl-handle'];
  return typeof kind === 'string' && KIND_PATTERN.test(kind) ? kind : undefined;
}

/**
 * Builds the marker a client handler returns in place of a real id.
 * This does not mint the public handle. The server does that.
 */
export function handleMarker(kind: string, realId: string, label?: string): HandleMarker {
  if (!KIND_PATTERN.test(kind)) throw new Error(`Invalid handle kind: ${kind}`);
  if (realId.length === 0) throw new Error('Handle id is empty');
  const marker: HandleMarker = { $vlHandle: { kind, id: realId } };
  if (label !== undefined) marker.$vlHandle.label = label;
  return marker;
}

/**
 * Resolves the confirmation mode for an action, including the tier default.
 */
export function confirmationFor(
  risk: Risk,
  confirm?: { require: ConfirmRequire } | undefined,
): ConfirmRequire {
  if (confirm) assertConfirm(risk, confirm.require, '<action>');
  if (risk === 'read') return 'none';
  if (risk === 'write') return confirm?.require ?? 'voice';
  return 'tap';
}

/**
 * Validates a manifest and returns it.
 * Sensitive actions reject free-form leaves. Confirmation cannot be weakened past the tier floor.
 */
export function defineActions<const M extends ActionManifest>(manifest: M): M {
  for (const [name, action] of Object.entries(manifest)) {
    validateAction(name, action);
  }
  return manifest;
}

function validateAction(name: string, action: ActionDefinition): void {
  if (!ACTION_NAME.test(name)) fail(name, 'action name must match [a-z][a-z0-9_]{0,63}');
  if (!isRisk(action.risk)) fail(name, 'risk must be read, write, or sensitive');
  if (action.executor !== 'client' && action.executor !== 'server') {
    fail(name, 'executor must be client or server');
  }
  if (typeof action.description !== 'string' || action.description.trim().length === 0) {
    fail(name, 'description must be a non-empty string');
  }
  if (!Array.isArray(action.scopes) || action.scopes.some((scope) => typeof scope !== 'string' || scope.length === 0)) {
    fail(name, 'scopes must be an array of non-empty strings');
  }
  if (!isZodSchema(action.input)) fail(name, 'input must be a Zod schema');
  if (action.confirm) assertConfirm(action.risk, action.confirm.require, name);
  assertFreeform(name, action);
  if (action.risk === 'sensitive' && !hasFreeformOptOut(action)) {
    const leaf = sensitiveLeafError(action.input, 'input');
    if (leaf) fail(name, leaf);
  }
}

function assertFreeform(name: string, action: ActionDefinition): void {
  if (action.allowFreeform === undefined) return;
  const reason = action.allowFreeform.reason;
  if (typeof reason !== 'string' || reason.trim().length === 0) {
    fail(name, 'allowFreeform.reason must be a non-empty string');
  }
  if (action.risk === 'sensitive') {
    fail(name, 'allowFreeform cannot opt a sensitive action out of the closed-input rule');
  }
}

function hasFreeformOptOut(action: ActionDefinition): boolean {
  return action.risk !== 'sensitive' && typeof action.allowFreeform?.reason === 'string' && action.allowFreeform.reason.trim().length > 0;
}

function assertConfirm(risk: Risk, require: ConfirmRequire, name: string): void {
  if (require !== 'none' && require !== 'voice' && require !== 'tap') {
    fail(name, 'confirm.require must be none, voice, or tap');
  }
  if (risk === 'read' && require !== 'none') {
    fail(name, 'read actions only allow confirmation none');
  }
  if (risk === 'sensitive' && require !== 'tap') {
    fail(name, 'sensitive actions only allow confirmation tap');
  }
  if (risk === 'write' && require === 'tap') {
    fail(name, 'write actions may use voice or be lowered to none, not tap');
  }
}

function sensitiveLeafError(schema: ZodType, path: string): string | null {
  const type = schema.type;
  if (
    type === 'optional' ||
    type === 'nullable' ||
    type === 'default' ||
    type === 'prefault' ||
    type === 'nonoptional' ||
    type === 'readonly'
  ) {
    return sensitiveLeafError(innerType(schema), path);
  }
  if (type === 'object') {
    const shape = objectShape(schema);
    const catchall = (schema.def as { catchall?: ZodType }).catchall;
    if (catchall) return `${path} allows arbitrary keys`;
    for (const key of Object.keys(shape)) {
      const child = shape[key];
      if (!child) return `${path}.${key} is missing a schema`;
      const error = sensitiveLeafError(child, `${path}.${key}`);
      if (error) return error;
    }
    return null;
  }
  if (type === 'array') {
    return sensitiveLeafError(elementType(schema), `${path}[]`);
  }
  if (type === 'tuple') {
    const def = schema.def as { items?: ZodType[]; rest?: ZodType | null };
    for (let index = 0; index < (def.items?.length ?? 0); index += 1) {
      const item = def.items?.[index];
      if (!item) return `${path}[${index}] is missing a schema`;
      const error = sensitiveLeafError(item, `${path}[${index}]`);
      if (error) return error;
    }
    if (def.rest) {
      const error = sensitiveLeafError(def.rest, `${path}[]`);
      if (error) return error;
    }
    return null;
  }
  if (type === 'union') {
    const options = (schema.def as { options?: ZodType[] }).options ?? [];
    if (options.length === 0) return `${path} is an empty union`;
    for (let index = 0; index < options.length; index += 1) {
      const option = options[index];
      if (!option) return `${path} has an empty union member`;
      const error = sensitiveLeafError(option, `${path}|${index}`);
      if (error) return error;
    }
    return null;
  }
  if (type === 'intersection') {
    const def = schema.def as { left?: ZodType; right?: ZodType };
    if (!def.left || !def.right) return `${path} is an incomplete intersection`;
    return sensitiveLeafError(def.left, path) ?? sensitiveLeafError(def.right, path);
  }
  if (type === 'enum') {
    const values = Object.values((schema.def as { entries?: Record<string, unknown> }).entries ?? {});
    if (values.length === 0) return `${path} is an empty enum`;
    if (!values.every((value) => typeof value === 'string')) return `${path} enum must contain only strings`;
    return null;
  }
  if (type === 'literal') {
    const values = (schema.def as { values?: unknown[] }).values ?? [];
    if (values.length === 0) return `${path} is an empty literal`;
    if (!values.every((value) => typeof value === 'string')) return `${path} literal must be a string`;
    return null;
  }
  if (type === 'boolean') return null;
  if (type === 'string') {
    return handleKindOf(schema) ? null : `${path} is a free-form string`;
  }
  if (type === 'number' || type === 'int') return `${path} is a free-form number`;
  return `${path} uses an unsupported schema (${type})`;
}

function unwrap(schema: ZodType): ZodType {
  let current = schema;
  while (
    current.type === 'optional' ||
    current.type === 'nullable' ||
    current.type === 'default' ||
    current.type === 'prefault' ||
    current.type === 'nonoptional' ||
    current.type === 'readonly'
  ) {
    current = innerType(current);
  }
  return current;
}

function innerType(schema: ZodType): ZodType {
  const inner = (schema.def as { innerType?: ZodType }).innerType;
  if (!inner) throw new Error('Expected a wrapped Zod schema');
  return inner;
}

function objectShape(schema: ZodType): Record<string, ZodType> {
  return (schema.def as { shape?: Record<string, ZodType> }).shape ?? {};
}

function elementType(schema: ZodType): ZodType {
  const element = (schema.def as { element?: ZodType }).element;
  if (!element) throw new Error('Expected an array schema');
  return element;
}

function isZodSchema(value: unknown): value is ZodType {
  return typeof value === 'object' && value !== null && 'safeParse' in value && typeof (value as { type?: unknown }).type === 'string';
}

function isRisk(value: unknown): value is Risk {
  return value === 'read' || value === 'write' || value === 'sensitive';
}

function fail(name: string, message: string): never {
  throw new Error(`defineActions: ${name}: ${message}`);
}
