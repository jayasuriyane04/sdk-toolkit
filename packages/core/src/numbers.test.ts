import { describe, expect, it } from 'vitest';
import { NumberNormalizeError, normalizeNumbers } from './index.js';

const cases: Array<[mode: 'digits' | 'amount', input: string, output: string]> = [
  ['digits', 'do', 'do'],
  ['digits', 'do teen char', 'do teen char'],
  ['digits', 'ek do teen char', '1234'],
  ['digits', 'double five', '55'],
  ['digits', 'triple zero', '000'],
  ['digits', 'nine eight double four', '9844'],
  ['digits', 'nine eight double four two one', '984421'],
  ['digits', 'zero zero zero zero', '0000'],
  ['digits', 'oh oh oh oh', '0000'],
  ['digits', 'ek do teen', 'ek do teen'],
  ['digits', 'char chaar paanch chhe', '4456'],
  ['digits', 'saat aath nau shunya', '7890'],
  ['digits', 'onnu rendu moonu naalu', '1234'],
  ['digits', 'anju aaru ezhu ettu', '5678'],
  ['digits', 'onbadhu poojyam double onnu', '9011'],
  ['digits', '१ २ ३ ४', '1234'],
  ['digits', '௦ ௧ ௨ ௩', '0123'],
  ['digits', '९८', '98'],
  ['digits', 'call nine eight double four now', 'call 9844 now'],
  ['digits', 'double 5', '55'],
  ['digits', 'five.', 'five.'],
  ['digits', 'one two three four.', '1234'],
  ['amount', '1.5 lakh', '150000'],
  ['amount', '2,50,000', '250000'],
  ['amount', 'dedh sau', '150'],
  ['amount', 'dhai lakh', '250000'],
  ['amount', 'saade teen', '3.5'],
  ['amount', 'sava do', '2.25'],
  ['amount', 'paune char', '3.75'],
  ['amount', 'ek hazaar', '1000'],
  ['amount', 'do sau', '200'],
  ['amount', 'teen lakh', '300000'],
  ['amount', 'one hundred and five', '105'],
  ['amount', 'two thousand twenty one', '2021'],
  ['amount', 'two million', '2000000'],
  ['amount', 'twenty-one', '21'],
  ['amount', '1,000,000', '1000000'],
  ['amount', 'ek crore', '10000000'],
  ['amount', 'dedh crore', '15000000'],
  ['amount', 'saade teen sau', '350'],
  ['amount', 'zero', '0'],
  ['amount', 'oh', '0'],
  ['amount', 'onnu', '1'],
  ['amount', 'chaar hazaar', '4000'],
  ['amount', 'hundred', '100'],
  ['amount', 'twelve', '12'],
];

describe('normalizeNumbers', () => {
  it.each(cases)('%s: %s', (mode, input, output) => {
    expect(normalizeNumbers(input, mode)).toBe(output);
  });

  it('rejects an amount phrase that is ordinary speech', () => {
    expect(() => normalizeNumbers('hello there', 'amount')).toThrow(NumberNormalizeError);
  });

  it('covers at least 40 table cases', () => {
    expect(cases.length).toBeGreaterThanOrEqual(40);
  });
});
