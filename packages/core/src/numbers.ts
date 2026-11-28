/** How spoken numbers are interpreted. */
export type NumberMode = 'digits' | 'amount';

/**
 * Thrown when `amount` mode cannot read the whole utterance as one amount.
 */
export class NumberNormalizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NumberNormalizeError';
  }
}

const MICROS = 1_000_000n;

const DIGIT_WORDS: Record<string, string> = {
  zero: '0',
  oh: '0',
  shunya: '0',
  poojyam: '0',
  one: '1',
  ek: '1',
  onnu: '1',
  two: '2',
  do: '2',
  rendu: '2',
  three: '3',
  teen: '3',
  moonu: '3',
  four: '4',
  char: '4',
  chaar: '4',
  naalu: '4',
  five: '5',
  paanch: '5',
  anju: '5',
  six: '6',
  chhe: '6',
  aaru: '6',
  seven: '7',
  saat: '7',
  ezhu: '7',
  eight: '8',
  aath: '8',
  ettu: '8',
  nine: '9',
  nau: '9',
  onbadhu: '9',
};

const NATIVE_DIGITS: Record<string, string> = {};
for (const [chars, offset] of [
  ['०१२३४५६७८९', 0],
  ['௦௧௨௩௪௫௬௭௮௯', 0],
] as const) {
  [...chars].forEach((char, index) => {
    NATIVE_DIGITS[char] = String(index + offset);
  });
}

const SMALL_UNITS: Record<string, number> = {
  ...Object.fromEntries(Object.entries(DIGIT_WORDS).map(([word, digit]) => [word, Number(digit)])),
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const HUNDRED: Record<string, number> = { hundred: 100, sau: 100 };
const SCALE: Record<string, number> = {
  thousand: 1000,
  hazaar: 1000,
  lakh: 100_000,
  crore: 10_000_000,
  million: 1_000_000,
};

interface Piece {
  kind: 'ws' | 'word';
  raw: string;
}

/**
 * Normalizes spoken numbers.
 * `digits` keeps leading zeros and only rewrites a span that contains a multiplier
 * or at least four digit tokens. `amount` returns one canonical base-10 string.
 */
export function normalizeNumbers(text: string, mode: NumberMode): string {
  if (mode === 'digits') return normalizeDigits(text);
  if (mode === 'amount') return normalizeAmount(text);
  throw new NumberNormalizeError(`Unknown number mode: ${String(mode)}`);
}

function normalizeDigits(text: string): string {
  const pieces = lex(text);
  let out = '';
  let index = 0;
  while (index < pieces.length) {
    const piece = pieces[index];
    if (!piece) break;
    if (piece.kind === 'word' && isSpanToken(piece.raw)) {
      const end = spanEnd(pieces, index);
      const words = pieces.slice(index, end).filter((item) => item.kind === 'word');
      const expanded = tryExpand(words.map((item) => item.raw));
      if (expanded !== null) {
        out += expanded;
      } else {
        out += pieces
          .slice(index, end)
          .map((item) => transliterate(item.raw))
          .join('');
      }
      index = end;
      continue;
    }
    out += piece.kind === 'word' ? transliterate(piece.raw) : piece.raw;
    index += 1;
  }
  return out;
}

function lex(text: string): Piece[] {
  const pieces: Piece[] = [];
  for (const match of text.matchAll(/\s+|[^\s]+/g)) {
    const raw = match[0] ?? '';
    pieces.push({ kind: /^\s+$/.test(raw) ? 'ws' : 'word', raw });
  }
  return pieces;
}

function spanEnd(pieces: Piece[], start: number): number {
  let cursor = start;
  let lastWord = start;
  while (cursor < pieces.length) {
    const piece = pieces[cursor];
    if (!piece) break;
    if (piece.kind === 'ws') {
      cursor += 1;
      continue;
    }
    if (!isSpanToken(piece.raw)) break;
    lastWord = cursor;
    cursor += 1;
  }
  return lastWord + 1;
}

function isSpanToken(raw: string): boolean {
  const norm = normalizeToken(raw);
  return norm === 'double' || norm === 'triple' || analyzeDigits(norm) !== null;
}

function tryExpand(raws: string[]): string | null {
  let plain = 0;
  let phrase = false;
  const parts: string[] = [];
  for (let index = 0; index < raws.length; index += 1) {
    const norm = normalizeToken(raws[index] ?? '');
    if (norm === 'double' || norm === 'triple') {
      const next = analyzeDigits(normalizeToken(raws[index + 1] ?? ''));
      if (!next || next.digits.length !== 1) return null;
      phrase = true;
      parts.push(next.digits.repeat(norm === 'double' ? 2 : 3));
      index += 1;
      continue;
    }
    const digit = analyzeDigits(norm);
    if (!digit) return null;
    plain += digit.count;
    parts.push(digit.digits);
  }
  if (!phrase && plain < 4) return null;
  return parts.join('');
}

function analyzeDigits(norm: string): { digits: string; count: number } | null {
  if (norm.length === 0) return null;
  const word = DIGIT_WORDS[norm];
  if (word !== undefined) return { digits: word, count: 1 };
  if (/^[0-9]+$/.test(norm)) return { digits: norm, count: norm.length };
  const chars = [...norm];
  if (chars.every((char) => NATIVE_DIGITS[char] !== undefined)) {
    return { digits: chars.map((char) => NATIVE_DIGITS[char] ?? '').join(''), count: chars.length };
  }
  return null;
}

function transliterate(raw: string): string {
  return raw.replace(/[०-९௦-௯]/gu, (char) => NATIVE_DIGITS[char] ?? char);
}

function normalizeToken(raw: string): string {
  return raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase();
}

function normalizeAmount(text: string): string {
  const tokens = text
    .trim()
    .split(/[\s-]+/)
    .map((token) => token.toLowerCase())
    .filter((token) => token.length > 0 && token !== 'and');
  if (tokens.length === 0) throw new NumberNormalizeError('not an amount');
  let total = 0n;
  let current = 0n;
  let seen = false;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? '';
    if (token === 'dedh' || token === 'dhai' || token === 'saade' || token === 'sava' || token === 'paune') {
      if (current !== 0n) throw new NumberNormalizeError('amount modifier follows a number');
      if (token === 'dedh') {
        current = 1_500_000n;
        seen = true;
        continue;
      }
      if (token === 'dhai') {
        current = 2_500_000n;
        seen = true;
        continue;
      }
      const next = readSimple(tokens, index + 1);
      const delta = token === 'saade' ? 500_000n : token === 'sava' ? 250_000n : -250_000n;
      if (next.micros + delta < 0n) throw new NumberNormalizeError('amount modifier underflow');
      current = next.micros + delta;
      seen = true;
      index = next.next - 1;
      continue;
    }
    const numeric = numericMicros(token);
    if (numeric !== null) {
      if (current !== 0n) throw new NumberNormalizeError('unexpected number');
      current = numeric;
      seen = true;
      continue;
    }
    const unit = SMALL_UNITS[token];
    if (unit !== undefined) {
      current += BigInt(unit) * MICROS;
      seen = true;
      continue;
    }
    const hundred = HUNDRED[token];
    if (hundred !== undefined) {
      current = (current === 0n ? MICROS : current) * BigInt(hundred);
      seen = true;
      continue;
    }
    const scale = SCALE[token];
    if (scale !== undefined) {
      total += (current === 0n ? MICROS : current) * BigInt(scale);
      current = 0n;
      seen = true;
      continue;
    }
    throw new NumberNormalizeError(`unrecognized amount token: ${token}`);
  }
  if (!seen) throw new NumberNormalizeError('not an amount');
  return formatMicros(total + current);
}

function readSimple(tokens: string[], start: number): { micros: bigint; next: number } {
  const token = tokens[start];
  if (token === undefined) throw new NumberNormalizeError('amount modifier is missing a number');
  const numeric = numericMicros(token);
  if (numeric !== null) return { micros: numeric, next: start + 1 };
  const first = SMALL_UNITS[token];
  if (first === undefined) throw new NumberNormalizeError('amount modifier is missing a number');
  let value = first;
  let next = start + 1;
  const follower = tokens[next];
  if (follower !== undefined && first >= 20 && first % 10 === 0) {
    const second = SMALL_UNITS[follower];
    if (second !== undefined && second < 10) {
      value += second;
      next += 1;
    }
  }
  return { micros: BigInt(value) * MICROS, next };
}

function numericMicros(token: string): bigint | null {
  if (!/^[\d,]+(?:\.\d+)?$/.test(token)) return null;
  if (token.startsWith(',') || token.endsWith(',') || token.includes(',,')) return null;
  const stripped = token.replace(/,/g, '');
  if (!/^\d+(?:\.\d+)?$/.test(stripped)) return null;
  const [whole = '0', fraction = ''] = stripped.split('.');
  if (fraction.length > 6) throw new NumberNormalizeError('amount has too many decimal places');
  const frac = (fraction + '000000').slice(0, 6);
  return BigInt(whole) * MICROS + BigInt(frac);
}

function formatMicros(value: bigint): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const whole = absolute / MICROS;
  const fraction = absolute % MICROS;
  const sign = negative ? '-' : '';
  if (fraction === 0n) return `${sign}${whole.toString()}`;
  const decimals = fraction.toString().padStart(6, '0').replace(/0+$/u, '');
  return `${sign}${whole.toString()}.${decimals}`;
}
