import { describe, expect, it } from 'vitest';
import { chromeStrings, isVoiceFillForbidden, redactText } from './index.js';

describe('field policy', () => {
  it('keeps postal pin names and rejects secret controls', () => {
    expect(isVoiceFillForbidden({ name: 'pincode' })).toBe(false);
    expect(isVoiceFillForbidden({ id: 'pin_code' })).toBe(false);
    expect(isVoiceFillForbidden({ name: 'pin-code' })).toBe(false);
    expect(isVoiceFillForbidden({ name: 'PIN-CODE' })).toBe(false);
    expect(isVoiceFillForbidden({ id: 'pin' })).toBe(true);
    expect(isVoiceFillForbidden({ name: 'my-pin' })).toBe(true);
    expect(isVoiceFillForbidden({ type: 'password' })).toBe(true);
    expect(isVoiceFillForbidden({ type: 'file' })).toBe(true);
    expect(isVoiceFillForbidden({ type: 'hidden' })).toBe(true);
    expect(isVoiceFillForbidden({ name: 'otp_code' })).toBe(true);
    expect(isVoiceFillForbidden({ autocomplete: 'cc-number' })).toBe(true);
    expect(isVoiceFillForbidden({ autocomplete: 'section-user one-time-code' })).toBe(true);
    expect(isVoiceFillForbidden({ autocomplete: 'current-password' })).toBe(true);
    expect(isVoiceFillForbidden({ voicelayer: 'off', name: 'title' })).toBe(true);
    expect(isVoiceFillForbidden({ type: 'text', name: 'title', id: 'title' })).toBe(false);
  });
});

describe('redaction', () => {
  it('masks the listed patterns and leaves short digit runs', () => {
    expect(redactText('mail user@example.com today')).toBe('mail [redacted] today');
    expect(redactText('reach +91 9876543210 now')).toBe('reach [redacted] now');
    expect(redactText('reach 09876543210 now')).toBe('reach [redacted] now');
    expect(redactText('id 1234 5678 9012 end')).toBe('id [redacted] end');
    expect(redactText('pan ABCDE1234F end')).toBe('pan [redacted] end');
    expect(redactText('card 4111 1111 1111 1111 end')).toBe('card [redacted] end');
    expect(redactText('card 4111111111111111 end')).toBe('card [redacted] end');
    expect(redactText('run 1234567890123456 end')).toBe('run [redacted] end');
    expect(redactText('short 1234567 stays')).toBe('short 1234567 stays');
  });

  it('does not destroy an opaque handle that contains digits', () => {
    const handle = 'h_item_1234567890';
    expect(redactText(`use ${handle} please`)).toBe(`use ${handle} please`);
  });
});

describe('chrome strings', () => {
  it('covers english, hindi, and tamil', () => {
    for (const locale of ['en', 'hi', 'ta'] as const) {
      const strings = chromeStrings(locale);
      expect(strings.micStart.length).toBeGreaterThan(0);
      expect(strings.micStop.length).toBeGreaterThan(0);
      expect(strings.listening.length).toBeGreaterThan(0);
      expect(strings.heard.length).toBeGreaterThan(0);
      expect(strings.approve.length).toBeGreaterThan(0);
      expect(strings.cancel.length).toBeGreaterThan(0);
      expect(strings.expired.length).toBeGreaterThan(0);
      expect(strings.wisprFallback).toContain('WISPR_API_KEY');
    }
    expect(chromeStrings('en').wisprFallback).toBe('WISPR_API_KEY not set — using browser speech');
  });
});
