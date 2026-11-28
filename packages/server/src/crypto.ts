import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * Compares two strings with a timing-safe compare.
 * Unequal lengths still perform a compare and return false.
 */
export function safeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  if (leftBytes.length !== rightBytes.length) {
    timingSafeEqual(leftBytes, leftBytes);
    return false;
  }
  return timingSafeEqual(leftBytes, rightBytes);
}

/** Hex HMAC-SHA256. */
export function hmacHex(secret: string, message: string): string {
  return createHmac('sha256', secret).update(message).digest('hex');
}

/** Hex SHA-256 of the raw UTF-8 text. */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * Grant signature over `sessionId|intentId|action|argsHash`.
 */
export function signGrant(secret: string, sessionId: string, intentId: string, action: string, argsHash: string): string {
  return hmacHex(secret, `${sessionId}|${intentId}|${action}|${argsHash}`);
}

/** 10-character suffix that does not contain eight digits in a row. */
export function randomHandleSuffix(): string {
  for (;;) {
    let suffix = '';
    const bytes = randomBytes(24);
    for (const byte of bytes) {
      if (byte >= 252) continue;
      suffix += ALPHABET[byte % ALPHABET.length] ?? '';
      if (suffix.length === 10) break;
    }
    if (suffix.length === 10 && !/\d{8}/.test(suffix)) return suffix;
  }
}

/** URL-safe base64 without padding. */
export function base64UrlEncode(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

/** Decodes URL-safe base64. Returns undefined when the input is not valid base64. */
export function base64UrlDecode(value: string): string | undefined {
  try {
    return Buffer.from(value, 'base64url').toString('utf8');
  } catch {
    return undefined;
  }
}

/** Random id with a short prefix. */
export function randomId(prefix: string): string {
  return `${prefix}_${randomBytes(16).toString('hex')}`;
}
