import { describe, expect, it } from 'vitest';
import { downsampleToPcm16, pcmToWav, PcmRecorder, startMicCapture, WAV_SAMPLE_RATE } from './wav.js';

describe('wav', () => {
  it('writes a 44-byte PCM header around the samples', () => {
    const wav = pcmToWav(Int16Array.from([1, -2, 300]), WAV_SAMPLE_RATE);
    expect(wav.length).toBe(44 + 6);
    expect(ascii(wav, 0, 4)).toBe('RIFF');
    expect(ascii(wav, 8, 4)).toBe('WAVE');
    expect(ascii(wav, 12, 4)).toBe('fmt ');
    expect(ascii(wav, 36, 4)).toBe('data');
    const view = new DataView(wav.buffer);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(6);
    expect(view.getInt16(44, true)).toBe(1);
    expect(view.getInt16(46, true)).toBe(-2);
    expect(view.getInt16(48, true)).toBe(300);
  });

  it('averages a float channel down to 16 kHz', () => {
    const pcm = downsampleToPcm16(Float32Array.from([1, 1, -1, -1]), 32_000, 16_000);
    expect(pcm.length).toBe(2);
    expect(pcm[0]).toBe(32767);
    expect(pcm[1]).toBe(-32768);
  });

  it('drops samples once the recording reaches 60 seconds', () => {
    let now = 0;
    const recorder = new PcmRecorder(() => now);
    recorder.push(Int16Array.from([7, 8]), 0);
    now = 60_000;
    recorder.push(Int16Array.from([9]), now);
    const wav = recorder.toWav();
    expect(wav.length).toBe(44 + 4);
    expect(new DataView(wav.buffer).getInt16(44, true)).toBe(7);
  });

  it('does not request a microphone when the browser has none', async () => {
    await expect(startMicCapture(new PcmRecorder())).resolves.toBeNull();
  });
});

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}
