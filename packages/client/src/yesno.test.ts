import { describe, expect, it } from 'vitest';
import { classifyConfirmation } from './yesno.js';

describe('classifyConfirmation', () => {
  it.each(['yes', ' yeah ', 'YEP', 'okay.', 'OK!', 'haan', 'theek   hai', 'aamaa', 'seri'])(
    'accepts %j',
    (transcript) => {
      expect(classifyConfirmation(transcript)).toBe('yes');
    },
  );

  it.each(['no', 'Nope', 'nahi', 'nahin', 'venda', 'illa'])('rejects %j', (transcript) => {
    expect(classifyConfirmation(transcript)).toBe('no');
  });

  it.each(['हाँ', 'हां।', 'जी हाँ', 'ஆமா', 'ஆம்.', 'சரி'])('accepts native script %j', (transcript) => {
    expect(classifyConfirmation(transcript)).toBe('yes');
  });

  it.each(['नहीं', 'नहीं।', 'வேண்டாம்', 'இல்லை'])('rejects native script %j', (transcript) => {
    expect(classifyConfirmation(transcript)).toBe('no');
  });

  it('does not treat a sentence that contains okay as approval', () => {
    expect(classifyConfirmation('please say okay now')).toBe('unclear');
    expect(classifyConfirmation('yes no')).toBe('unclear');
    expect(classifyConfirmation('I think yes')).toBe('unclear');
  });
});
