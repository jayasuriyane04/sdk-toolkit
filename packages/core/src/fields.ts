/** Attributes the field-policy helper needs. Values of the control are not accepted. */
export interface FieldPolicyTarget {
  /** Input type, compared case-insensitively. */
  type?: string;
  /** HTML autocomplete token list. */
  autocomplete?: string | null;
  /** Control name. */
  name?: string | null;
  /** Control id. */
  id?: string | null;
  /** Raw `data-voicelayer` attribute. `off` removes the field from voice fill. */
  voicelayer?: string | null;
}

const POSTAL_PIN = new Set(['pincode', 'pin_code', 'pin-code']);
const SECRET_NAME = /(otp|cvv|cvc|password|passcode|\bpin\b)/i;

/**
 * Returns whether a control must be omitted from form snapshots and rejected by `form_fill`.
 * Postal `pincode`, `pin_code`, and `pin-code` stay allowed. A bare `pin` does not.
 */
export function isVoiceFillForbidden(field: FieldPolicyTarget): boolean {
  const type = field.type?.toLowerCase() ?? '';
  if (type === 'password' || type === 'file' || type === 'hidden') return true;
  if ((field.voicelayer ?? '').toLowerCase() === 'off') return true;
  if (autocompleteForbidden(field.autocomplete)) return true;
  if (nameForbidden(field.name) || nameForbidden(field.id)) return true;
  return false;
}

function autocompleteForbidden(value: string | null | undefined): boolean {
  if (!value) return false;
  return value.split(/\s+/).some((token) => {
    const normalized = token.toLowerCase();
    return (
      normalized.startsWith('cc-') ||
      normalized === 'one-time-code' ||
      normalized === 'current-password' ||
      normalized === 'new-password'
    );
  });
}

function nameForbidden(value: string | null | undefined): boolean {
  if (!value) return false;
  if (POSTAL_PIN.has(value.toLowerCase())) return false;
  return SECRET_NAME.test(value);
}
