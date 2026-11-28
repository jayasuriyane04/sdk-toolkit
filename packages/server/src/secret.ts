import { randomBytes } from 'node:crypto';

let ephemeralSecret: string | undefined;

/**
 * Loads `VOICELAYER_SECRET`.
 * In production a missing secret refuses startup. In development an ephemeral secret is
 * generated once per process. The secret itself is never printed.
 */
export function loadVoiceSecret(): string {
  const configured = process.env['VOICELAYER_SECRET'];
  if (configured && configured.length > 0) return configured;
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error('VOICELAYER_SECRET is required when NODE_ENV is production');
  }
  if (!ephemeralSecret) {
    ephemeralSecret = randomBytes(32).toString('hex');
    console.warn('VOICELAYER_SECRET is missing; generated an ephemeral development secret for this process.');
  }
  return ephemeralSecret;
}
