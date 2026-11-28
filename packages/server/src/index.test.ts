import { describe, expect, it } from 'vitest';
import { createVoiceServer } from './index.js';

describe('@voicelayer/server', () => {
  it('exports the server factory', () => {
    expect(typeof createVoiceServer).toBe('function');
  });
});
