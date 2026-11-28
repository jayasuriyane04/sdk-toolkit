import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

/**
 * Serializes a JSON value with lexicographically sorted object keys at every level.
 * Arrays keep their sequence. Undefined object keys are omitted. Strings use JSON escaping.
 * There is no insignificant whitespace.
 */
export function canonicalJson(value: unknown): string {
  return serialize(value);
}

/**
 * Hex SHA-256 of {@link canonicalJson} over UTF-8 bytes.
 * Used as `argsHash` for intents, grants, and client executor checks.
 */
export function argsHash(value: unknown): string {
  return bytesToHex(sha256(utf8ToBytes(canonicalJson(value))));
}

/**
 * Compares two strings in constant time relative to the longer input.
 * A length mismatch still returns false and does not throw.
 */
export function timingSafeEqualString(left: string, right: string): boolean {
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let index = 0; index < length; index += 1) {
    const a = index < left.length ? left.charCodeAt(index) : 0;
    const b = index < right.length ? right.charCodeAt(index) : 0;
    diff |= a ^ b;
  }
  return diff === 0;
}

function serialize(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('canonical JSON does not allow non-finite numbers');
    }
    return JSON.stringify(value);
  }
  if (typeof value === 'bigint' || typeof value === 'undefined' || typeof value === 'function' || typeof value === 'symbol') {
    throw new Error('canonical JSON does not allow this value');
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => (entry === undefined ? 'null' : serialize(entry))).join(',')}]`;
  }
  if (!isPlainObject(value)) {
    throw new Error('canonical JSON only supports plain objects');
  }
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort();
  const body = keys.map((key) => `${JSON.stringify(key)}:${serialize(value[key])}`).join(',');
  return `{${body}}`;
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}
