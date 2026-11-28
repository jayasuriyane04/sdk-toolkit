const HANDLE_TOKEN = /(?<![\p{L}\p{N}_])h_[a-z][a-z0-9_]{0,31}_[a-z0-9]{10}/gu;
const EMAIL = /(?<![\p{L}\p{N}_])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}(?![\p{L}\p{N}_])/gu;
const PAN = /(?<![\p{L}\p{N}])[A-Za-z]{5}[0-9]{4}[A-Za-z](?![\p{L}\p{N}])/gu;

const REPLACEMENT = '[redacted]';

/**
 * Masks contact and identifier patterns in text bound for the model or the audit log.
 * Opaque handles are left intact so redaction cannot destroy a handle the model must echo.
 * The original matched text is not returned.
 */
export function redactText(input: string): string {
  const slots: string[] = [];
  const shielded = input.replace(HANDLE_TOKEN, (match) => {
    const token = `«H${slots.length.toString(36)}»`;
    slots.push(match);
    return token;
  });
  const redacted = redactUnshielded(shielded);
  return redacted.replace(/«H[0-9a-z]+»/g, (token) => {
    const index = Number.parseInt(token.slice(2, -1), 36);
    return slots[index] ?? REPLACEMENT;
  });
}

function redactUnshielded(input: string): string {
  let cursor = 0;
  let out = '';
  while (cursor < input.length) {
    const email = matchAt(EMAIL, input, cursor);
    const pan = matchAt(PAN, input, cursor);
    const number = matchNumber(input, cursor);
    const best = longest(cursor, [email, pan, number]);
    if (!best) {
      out += input[cursor] ?? '';
      cursor += 1;
      continue;
    }
    out += REPLACEMENT;
    cursor = best;
  }
  return out;
}

function matchAt(pattern: RegExp, input: string, index: number): number | null {
  pattern.lastIndex = index;
  const match = pattern.exec(input);
  if (!match || match.index !== index) return null;
  return index + match[0].length;
}

function longest(start: number, ends: Array<number | null>): number | null {
  let best: number | null = null;
  for (const end of ends) {
    if (end === null || end <= start) continue;
    if (best === null || end > best) best = end;
  }
  return best;
}

function matchNumber(input: string, index: number): number | null {
  const prefixed = matchPrefixedMobile(input, index);
  const separated = readSeparatedDigits(input, index);
  let best: number | null = null;
  if (prefixed) best = prefixed;
  if (separated && shouldRedactDigits(separated) && (best === null || separated.end > best)) {
    best = separated.end;
  }
  return best;
}

function matchPrefixedMobile(input: string, index: number): number | null {
  if (!input.startsWith('+91', index)) return null;
  let cursor = index + 3;
  if (input[cursor] === ' ' || input[cursor] === '-') cursor += 1;
  const body = readSeparatedDigits(input, cursor);
  if (!body) return null;
  if (body.digits.length !== 10 || !/^[6-9]/.test(body.digits)) return null;
  if (body.groups.some((group) => group.length > 10)) return null;
  return body.end;
}

interface DigitRun {
  end: number;
  digits: string;
  groups: string[];
  separators: string[];
}

function readSeparatedDigits(input: string, index: number): DigitRun | null {
  const first = input[index];
  if (first === undefined || !isAsciiDigit(first)) return null;
  let cursor = index;
  let digits = '';
  const groups: string[] = [];
  const separators: string[] = [];
  let current = '';
  while (cursor < input.length) {
    const char = input[cursor];
    if (char !== undefined && isAsciiDigit(char)) {
      current += char;
      digits += char;
      cursor += 1;
      continue;
    }
    const next = input[cursor + 1];
    if ((char === ' ' || char === '-') && current.length > 0 && next !== undefined && isAsciiDigit(next)) {
      groups.push(current);
      separators.push(char);
      current = '';
      cursor += 1;
      continue;
    }
    break;
  }
  if (current.length > 0) groups.push(current);
  if (digits.length === 0) return null;
  return { end: cursor, digits, groups, separators };
}

function shouldRedactDigits(run: DigitRun): boolean {
  if (run.separators.length === 0) return run.digits.length >= 8;
  if (isSpacedAadhaar(run)) return true;
  if (run.digits.length >= 13 && run.digits.length <= 19 && luhnValid(run.digits)) return true;
  if (isMobileRun(run)) return true;
  return false;
}

function isSpacedAadhaar(run: DigitRun): boolean {
  return (
    run.digits.length === 12 &&
    run.groups.length === 3 &&
    run.groups.every((group) => group.length === 4) &&
    run.separators.every((separator) => separator === ' ')
  );
}

function isMobileRun(run: DigitRun): boolean {
  if (run.digits.length === 11 && run.digits.startsWith('0') && /^0[6-9]\d{9}$/.test(run.digits)) {
    return true;
  }
  return run.digits.length === 10 && /^[6-9]\d{9}$/.test(run.digits);
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = (digits.charCodeAt(index) ?? 0) - 48;
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

function isAsciiDigit(char: string): boolean {
  return char >= '0' && char <= '9';
}
