import { describe, expect, it } from 'vitest';
import { EnergyVad } from './vad.js';

function frame(value: number, samples = 160): Int16Array {
  return Int16Array.from({ length: samples }, () => value);
}

describe('EnergyVad', () => {
  it('ends after speech and a pause', () => {
    const vad = new EnergyVad({
      sampleRate: 16_000,
      threshold: 0.05,
      minSpeechMs: 30,
      silenceMs: 20,
      maxMs: 5_000,
      noSpeechMs: 5_000,
    });
    expect(vad.push(frame(12_000))).toBeNull();
    expect(vad.push(frame(12_000))).toBeNull();
    expect(vad.push(frame(12_000))).toBe('start');
    expect(vad.push(frame(0))).toBeNull();
    expect(vad.push(frame(0))).toBe('end');
  });

  it('ends when nobody speaks', () => {
    const vad = new EnergyVad({
      sampleRate: 16_000,
      threshold: 0.05,
      minSpeechMs: 30,
      silenceMs: 20,
      maxMs: 5_000,
      noSpeechMs: 20,
    });
    expect(vad.push(frame(0))).toBeNull();
    expect(vad.push(frame(0))).toBe('end');
  });
});
