import {
  confirmationFor,
  isVoiceFillForbidden,
  type ActionDefinition,
  type ActionManifest,
  type FieldPolicyTarget,
  type FormSnapshot,
  type ReasonCode,
} from '@voicelayer/core';
import { hasUnknownKeys, resolveHandles, resolveSpokenNumberHandles } from './handles.js';
import type { SessionData } from './session.js';

/** What the engine decided for one proposed call. */
export type PolicyDecision =
  | { type: 'allow'; args: unknown }
  | { type: 'confirm'; args: unknown; require: 'tap' | 'voice' }
  | { type: 'block'; reason: ReasonCode };

export interface PolicyLimits {
  sensitivePerSession: number;
  maxToolStepsPerTurn: number;
}

/**
 * Decides a proposed call. The model cannot supply a flag that skips this function.
 * Checks: known action, shape, schema, scope, handles, form rules, limits, tier.
 */
export function decideCall(input: {
  actions: ActionManifest;
  session: SessionData;
  name: string;
  args: unknown;
  scope: string;
  forms: FormSnapshot[];
  toolSteps: number;
  limits: PolicyLimits;
}): PolicyDecision {
  const action = input.actions[input.name];
  if (!action) return { type: 'block', reason: 'UNKNOWN_ACTION' };
  if (hasUnknownKeys(action.input, input.args)) return { type: 'block', reason: 'SCHEMA_INVALID' };

  const parsed = action.input.safeParse(input.args);
  if (!parsed.success) {
    return { type: 'block', reason: classifySchemaFailure(action, input.args, input.session) };
  }
  if (!inScope(action, input.scope)) return { type: 'block', reason: 'OUT_OF_SCOPE' };
  const resolved = resolveHandles(action.input, parsed.data, input.session);
  if (!resolved.ok) return { type: 'block', reason: resolved.reason };

  const formReason = formDecision(input.name, parsed.data, input.forms);
  if (formReason) return { type: 'block', reason: formReason };

  if (input.toolSteps >= input.limits.maxToolStepsPerTurn) {
    return { type: 'block', reason: 'LIMIT_EXCEEDED' };
  }

  const args = resolveSpokenNumberHandles(input.session, resolved.value);
  const require = confirmationFor(action.risk, action.confirm);
  if (require === 'none') return { type: 'allow', args };

  if (action.risk === 'sensitive' && input.session.sensitiveIntents >= input.limits.sensitivePerSession) {
    return { type: 'block', reason: 'LIMIT_EXCEEDED' };
  }
  return { type: 'confirm', args, require };
}

function classifySchemaFailure(action: ActionDefinition, args: unknown, session: SessionData): ReasonCode {
  const issues = action.input.safeParse(args);
  if (issues.success) return 'SCHEMA_INVALID';
  const onlyHandleFormat = issues.error.issues.every((issue) => issue.code === 'invalid_format');
  if (!onlyHandleFormat) return 'SCHEMA_INVALID';
  const resolved = resolveHandles(action.input, args, session);
  return resolved.ok ? 'SCHEMA_INVALID' : resolved.reason;
}

function inScope(action: ActionDefinition, scope: string): boolean {
  return action.scopes.includes('*') || action.scopes.includes(scope);
}

function formDecision(name: string, args: unknown, forms: FormSnapshot[]): ReasonCode | undefined {
  if (name !== 'form_fill' && name !== 'form_review') return undefined;
  if (!args || typeof args !== 'object') return 'SCHEMA_INVALID';
  const formId = (args as { form?: unknown }).form;
  if (typeof formId !== 'string') return 'SCHEMA_INVALID';
  const snapshot = forms.find((form) => form.form === formId);
  if (!snapshot) return 'FORM_UNKNOWN';
  if (name === 'form_review') return undefined;
  const values = (args as { values?: unknown }).values;
  if (!Array.isArray(values)) return 'SCHEMA_INVALID';
  for (const entry of values) {
    if (!entry || typeof entry !== 'object') return 'FORM_FIELD_INVALID';
    const field = (entry as { field?: unknown }).field;
    if (typeof field !== 'string') return 'FORM_FIELD_INVALID';
    const described = snapshot.fields.find((item) => item.key === field);
    const target: FieldPolicyTarget = { name: field, id: field };
    if (described?.type) target.type = described.type;
    if (isVoiceFillForbidden(target)) {
      return 'FORM_FIELD_FORBIDDEN';
    }
    if (!described) return 'FORM_FIELD_INVALID';
  }
  return undefined;
}

/** Removes field values from snapshots before they are shown to the model. */
export function minimizeForms(forms: FormSnapshot[]): FormSnapshot[] {
  return forms.map((form) => ({
    form: form.form,
    fields: form.fields.map((field) => {
      const next: FormSnapshot['fields'][number] = {
        key: field.key,
        label: field.label,
        type: field.type,
        required: field.required,
        filled: field.filled,
        valid: field.valid,
      };
      if (field.options) {
        next.options = field.options.map((option) => ({ value: option.value, text: option.text }));
      }
      if (field.active) next.active = true;
      if (field.inputMode) next.inputMode = field.inputMode;
      return next;
    }),
  }));
}
