import {
  defineActions,
  isVoiceFillForbidden,
  z,
  type ActionDefinition,
  type FormSnapshot,
  type HandlerResult,
} from '@voicelayer/core';

/** Built-in form tools. Write actions with confirmation none. There is no submit tool. */
export const formBuiltinActions = defineActions({
  form_fill: {
    description: 'Fill named fields on a form. Do not submit the form.',
    risk: 'write',
    scopes: ['*'],
    executor: 'client',
    confirm: { require: 'none' },
    allowFreeform: { reason: 'built-in form fill accepts field text' },
    input: z.object({
      form: z.string().min(1),
      values: z.array(z.object({ field: z.string().min(1), value: z.string() })),
    }),
  },
  form_review: {
    description: 'Read a form back. Tell the user to tap the form submit control.',
    risk: 'write',
    scopes: ['*'],
    executor: 'client',
    confirm: { require: 'none' },
    input: z.object({ form: z.string().min(1) }),
  },
});

/** Returns the built-in action when `name` is reserved for forms. */
export function builtinFormAction(name: string): ActionDefinition | undefined {
  if (name === 'form_fill') return formBuiltinActions.form_fill;
  if (name === 'form_review') return formBuiltinActions.form_review;
  return undefined;
}

interface FieldRecord {
  key: string;
  label: string;
  type: string;
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  radios?: HTMLInputElement[];
}

interface FormRecord {
  key: string;
  form: HTMLFormElement;
  fields: Map<string, FieldRecord>;
}

interface UndoEntry {
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  value: string;
  checked: boolean;
}

/** Scans, fills, reviews, and restores forms. Snapshots never include field values. */
export interface FormController {
  attach(doc: Document): void;
  detach(): void;
  snapshots(): FormSnapshot[];
  fill(args: unknown): HandlerResult;
  review(args: unknown): { model: HandlerResult['model']; spoken: string };
  undo(): void;
}

/**
 * Creates the form controller for one voice client.
 * `mode` is read on each scan: `opt-in`, `all`, or `off`.
 */
export function createFormController(mode: () => 'opt-in' | 'all' | 'off'): FormController {
  const forms = new Map<string, FormRecord>();
  const formKeys = new WeakMap<HTMLFormElement, string>();
  const fieldKeys = new WeakMap<Element, string>();
  const undoStack: UndoEntry[][] = [];
  let doc: Document | null = null;
  let observer: MutationObserver | null = null;
  let sequence = 0;

  function refresh(): void {
    forms.clear();
    if (!doc || mode() === 'off') return;
    for (const form of doc.querySelectorAll('form')) {
      if (!(form instanceof HTMLFormElement) || !includeForm(form, mode())) continue;
      const key = form.id || form.getAttribute('name') || keyFor(formKeys, form, 'form');
      const fields = new Map<string, FieldRecord>();
      const radios = new Map<string, HTMLInputElement[]>();
      for (const element of form.querySelectorAll('input, select, textarea')) {
        if (!isControl(element) || isVoiceFillForbidden(policyOf(element))) continue;
        if (element instanceof HTMLInputElement && element.type === 'radio' && element.name) {
          const group = radios.get(element.name) ?? [];
          group.push(element);
          radios.set(element.name, group);
          continue;
        }
        const fieldKey = element.id || element.getAttribute('name') || keyFor(fieldKeys, element, 'field');
        fields.set(fieldKey, describe(fieldKey, element));
      }
      for (const [name, group] of radios) {
        const first = group[0];
        if (!first) continue;
        fields.set(name, {
          key: name,
          label: labelText(first),
          type: 'radio',
          element: first,
          radios: group,
        });
      }
      forms.set(key, { key, form, fields });
    }
  }

  function keyFor(map: WeakMap<object, string>, element: object, prefix: string): string {
    const existing = map.get(element);
    if (existing) return existing;
    sequence += 1;
    const key = `${prefix}_${sequence}`;
    map.set(element, key);
    return key;
  }

  return {
    attach(next) {
      this.detach();
      doc = next;
      refresh();
      observer = new MutationObserver(() => refresh());
      observer.observe(next.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-voicelayer', 'hidden', 'required', 'name', 'id', 'type', 'placeholder'],
      });
    },
    detach() {
      observer?.disconnect();
      observer = null;
      doc = null;
      forms.clear();
    },
    snapshots() {
      refresh();
      const snapshots: FormSnapshot[] = [];
      for (const record of forms.values()) {
        if (!formInScope(record.form)) continue;
        snapshots.push({
          form: record.key,
          fields: [...record.fields.values()].map((field) => {
            const options = fieldOptions(field);
            const snapshot: FormSnapshot['fields'][number] = {
              key: field.key,
              label: field.label,
              type: field.type,
              required: field.element.required,
              filled: isFilled(field),
              valid: field.element.checkValidity(),
            };
            if (options) snapshot.options = options;
            if (field.element.getAttribute('inputmode') === 'numeric-amount') snapshot.inputMode = 'numeric-amount';
            if (isActiveField(field)) snapshot.active = true;
            return snapshot;
          }),
        });
      }
      return snapshots;
    },
    fill(args) {
      refresh();
      const parsed = fillArgs(args);
      if (!parsed) return { model: { error: 'SCHEMA_INVALID' } };
      const record = forms.get(parsed.form);
      if (!record) return { model: { error: 'FORM_UNKNOWN' } };
      undoStack.push(capture(record));
      const fields = parsed.values.map((entry) => applyFill(record, entry.field, entry.value));
      highlightSubmit(record.form);
      return { model: { fields } };
    },
    review(args) {
      refresh();
      const form = typeof args === 'object' && args && 'form' in args && typeof args.form === 'string' ? args.form : '';
      const record = forms.get(form);
      if (!record) return { model: { error: 'FORM_UNKNOWN' }, spoken: '' };
      const fields = [...record.fields.values()].map((field) => ({
        key: field.key,
        filled: isFilled(field),
        valid: field.element.checkValidity(),
      }));
      const spoken = [...record.fields.values()]
        .map((field) => `${field.label}: ${readValue(field)}`)
        .join('. ');
      highlightSubmit(record.form);
      return { model: { fields }, spoken };
    },
    undo() {
      const entries = undoStack.pop();
      if (!entries) return;
      for (const entry of entries) restore(entry);
    },
  };
}

/**
 * Sets a control through the prototype value setter and dispatches input and change.
 * React listens for those events on the native setter path.
 */
export function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  const prototype = Object.getPrototypeOf(element) as object;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
  if (descriptor?.set) descriptor.set.call(element, value);
  else element.value = value;
  dispatchValueEvents(element);
}

function applyFill(record: FormRecord, field: string, value: string): { field: string; ok: boolean; error?: string } {
  const found = record.fields.get(field);
  if (!found) return { field, ok: false, error: 'FORM_FIELD_INVALID' };
  if (isVoiceFillForbidden(policyOf(found.element))) return { field, ok: false, error: 'FORM_FIELD_FORBIDDEN' };
  if (found.radios) clickRadio(found.radios, value);
  else if (found.element instanceof HTMLInputElement && found.element.type === 'checkbox') clickCheckbox(found.element, value);
  else if (found.element instanceof HTMLSelectElement) selectOption(found.element, value);
  else setNativeValue(found.element, value);
  found.element.style.outline = '3px solid Highlight';
  const ok = found.element.checkValidity();
  if (ok) return { field, ok };
  const message = stripSubmitted(found.element.validationMessage, value);
  return message.length > 0 ? { field, ok, error: message } : { field, ok };
}

function clickRadio(radios: HTMLInputElement[], value: string): void {
  const wanted = value.trim().toLowerCase();
  const match = radios.find((radio) => radio.value === value) ?? radios.find((radio) => labelText(radio).toLowerCase() === wanted);
  match?.click();
}

function clickCheckbox(element: HTMLInputElement, value: string): void {
  const enable = !/^(false|no|off|0|unchecked)$/i.test(value.trim());
  if (element.checked !== enable) element.click();
}

function selectOption(element: HTMLSelectElement, value: string): void {
  const wanted = value.trim().toLowerCase();
  const match = [...element.options].find((option) => option.value === value) ?? [...element.options].find((option) => option.text.trim().toLowerCase() === wanted);
  setNativeValue(element, match?.value ?? value);
}

function capture(record: FormRecord): UndoEntry[] {
  const entries: UndoEntry[] = [];
  for (const field of record.fields.values()) {
    const elements = field.radios ?? [field.element];
    for (const element of elements) {
      entries.push({ element, value: element.value, checked: element instanceof HTMLInputElement ? element.checked : false });
    }
  }
  return entries;
}

function restore(entry: UndoEntry): void {
  if (entry.element instanceof HTMLInputElement && (entry.element.type === 'checkbox' || entry.element.type === 'radio')) {
    entry.element.checked = entry.checked;
  }
  setNativeValue(entry.element, entry.value);
}

function readValue(field: FieldRecord): string {
  if (field.radios) return field.radios.find((radio) => radio.checked)?.value ?? '';
  if (field.element instanceof HTMLInputElement && field.element.type === 'checkbox') return field.element.checked ? 'yes' : 'no';
  return field.element.value;
}

function isActiveField(field: FieldRecord): boolean {
  const active = field.element.ownerDocument.activeElement;
  if (active === field.element) return true;
  return field.radios?.includes(active as HTMLInputElement) ?? false;
}

function isFilled(field: FieldRecord): boolean {
  if (field.radios) return field.radios.some((radio) => radio.checked);
  if (field.element instanceof HTMLInputElement && field.element.type === 'checkbox') return field.element.checked;
  return field.element.value.trim().length > 0;
}

function fieldOptions(field: FieldRecord): Array<{ value: string; text: string }> | undefined {
  if (field.element instanceof HTMLSelectElement) {
    return [...field.element.options].map((option) => ({ value: option.value, text: option.text.trim() }));
  }
  if (field.radios) return field.radios.map((radio) => ({ value: radio.value, text: labelText(radio) }));
  return undefined;
}

function describe(key: string, element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): FieldRecord {
  return { key, label: labelText(element), type: controlType(element), element };
}

function includeForm(form: HTMLFormElement, mode: 'opt-in' | 'all' | 'off'): boolean {
  if (mode === 'off') return false;
  if ((form.getAttribute('data-voicelayer') ?? '').toLowerCase() === 'off') return false;
  if (mode === 'all') return true;
  return form.hasAttribute('data-voicelayer');
}

function formInScope(form: HTMLFormElement): boolean {
  if (form.hidden || form.getAttribute('aria-hidden') === 'true') return false;
  const style = getComputedStyle(form);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

function isControl(element: Element): element is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  if (!(element instanceof HTMLInputElement)) return false;
  return !['submit', 'button', 'reset', 'image', 'password', 'file', 'hidden'].includes(element.type);
}

function policyOf(element: Element): Parameters<typeof isVoiceFillForbidden>[0] {
  const target: Parameters<typeof isVoiceFillForbidden>[0] = {};
  if (element instanceof HTMLInputElement) target.type = element.type;
  else if (element instanceof HTMLSelectElement) target.type = 'select';
  else target.type = 'textarea';
  const autocomplete = element.getAttribute('autocomplete');
  const name = element.getAttribute('name');
  const voicelayer = element.getAttribute('data-voicelayer');
  if (autocomplete !== null) target.autocomplete = autocomplete;
  if (name !== null) target.name = name;
  if (element.id) target.id = element.id;
  if (voicelayer !== null) target.voicelayer = voicelayer;
  return target;
}

function labelText(element: HTMLElement): string {
  const doc = element.ownerDocument;
  if (element.id) {
    const linked = doc.querySelector(`label[for="${cssEscape(element.id)}"]`);
    const text = clean(linked?.textContent ?? '');
    if (text) return text;
  }
  const wrapped = element.closest('label');
  const wrappedText = clean(wrapped?.textContent ?? '');
  if (wrappedText) return wrappedText;
  const labelledBy = element.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = clean(labelledBy.split(/\s+/).map((id) => doc.getElementById(id)?.textContent ?? '').join(' '));
    if (text) return text;
  }
  const aria = element.getAttribute('aria-label');
  if (aria?.trim()) return aria.trim();
  if ('placeholder' in element && typeof element.placeholder === 'string' && element.placeholder.trim()) return element.placeholder.trim();
  return element.getAttribute('name') ?? '';
}

function controlType(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): string {
  if (element instanceof HTMLSelectElement) return 'select';
  if (element instanceof HTMLTextAreaElement) return 'textarea';
  return element.type || 'text';
}

function highlightSubmit(form: HTMLFormElement): void {
  const submit = form.querySelector('button[type="submit"], input[type="submit"], button:not([type])');
  if (!(submit instanceof HTMLElement)) return;
  submit.style.outline = '3px solid Highlight';
  submit.scrollIntoView?.({ block: 'center' });
}

function stripSubmitted(message: string, value: string): string {
  if (value.length === 0) return message.trim();
  return message.split(value).join('').replace(/\s+/g, ' ').trim();
}

function dispatchValueEvents(element: HTMLElement): void {
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function fillArgs(value: unknown): { form: string; values: Array<{ field: string; value: string }> } | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as { form?: unknown; values?: unknown };
  if (typeof record.form !== 'string' || !Array.isArray(record.values)) return undefined;
  const values: Array<{ field: string; value: string }> = [];
  for (const entry of record.values) {
    if (!entry || typeof entry !== 'object') return undefined;
    const field = (entry as { field?: unknown }).field;
    const filled = (entry as { value?: unknown }).value;
    if (typeof field !== 'string' || typeof filled !== 'string') return undefined;
    values.push({ field, value: filled });
  }
  return { form: record.form, values };
}

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function cssEscape(value: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(value) : value.replace(/"/g, '\\"');
}
