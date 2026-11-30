/** How a whole utterance answers a pending voice confirmation. */
export type ConfirmationAnswer = 'yes' | 'no' | 'unclear';

const YES = new Set([
  'yes', 'yeah', 'yep', 'okay', 'ok', 'haan', 'haa', 'ji', 'theek hai', 'sari', 'aamaa', 'seri',
  // Native script, as speech-to-text returns Hindi and Tamil answers.
  'हाँ', 'हां', 'हा', 'जी', 'जी हाँ', 'जी हां', 'ठीक है', 'ஆமா', 'ஆம்', 'சரி',
]);
const NO = new Set(['no', 'nope', 'nahi', 'nahin', 'venda', 'illa', 'नहीं', 'नही', 'ना', 'வேண்டாம்', 'இல்லை', 'இல்ல']);

/**
 * Classifies a transcript as yes, no, or unclear.
 * The whole utterance must match one list entry after trimming, lowercasing,
 * collapsing whitespace, and ignoring punctuation at the ends.
 * A longer sentence is unclear, even when it contains a yes or no word.
 */
export function classifyConfirmation(transcript: string): ConfirmationAnswer {
  const text = transcript
    .trim()
    .replace(/^[\s"'“”.,!?;:।॥]+|[\s"'“”.,!?;:।॥]+$/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  const yes = YES.has(text);
  const no = NO.has(text);
  if (yes && no) return 'unclear';
  if (yes) return 'yes';
  if (no) return 'no';
  return 'unclear';
}
