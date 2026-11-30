import { EnergyVad } from './vad.js';

/** Sample rate of the WAV payload sent to speech-to-text. */
export const WAV_SAMPLE_RATE = 16_000;

/** Recording cap. Samples past this point are dropped. */
export const MAX_RECORDING_MS = 60_000;

/**
 * Wraps mono 16-bit PCM in a 44-byte WAV header.
 * `sampleRate` is stored in the header. The bytes are little-endian.
 */
export function pcmToWav(pcm: Int16Array, sampleRate = WAV_SAMPLE_RATE): Uint8Array {
  const dataBytes = pcm.length * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  writeAscii(bytes, 0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(bytes, 8, 'WAVE');
  writeAscii(bytes, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(bytes, 36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let index = 0; index < pcm.length; index += 1) {
    view.setInt16(44 + index * 2, pcm[index] ?? 0, true);
  }
  return bytes;
}

/** Encodes bytes as standard base64. */
export function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Converts one float sample in the range -1..1 to a signed 16-bit value. */
export function floatSampleToInt16(sample: number): number {
  const clamped = Math.max(-1, Math.min(1, sample));
  return clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
}

/** Converts a float channel to PCM without changing the sample rate. */
export function floatToPcm16(samples: Float32Array): Int16Array {
  const pcm = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    pcm[index] = floatSampleToInt16(samples[index] ?? 0);
  }
  return pcm;
}

/**
 * Downsamples a mono float channel to 16 kHz PCM.
 * Each output sample is the average of the source window.
 */
export function downsampleToPcm16(samples: Float32Array, fromRate: number, toRate = WAV_SAMPLE_RATE): Int16Array {
  if (fromRate <= 0 || toRate <= 0) throw new Error('Sample rate must be positive');
  if (fromRate === toRate) return floatToPcm16(samples);
  const ratio = fromRate / toRate;
  const length = Math.floor(samples.length / ratio);
  const pcm = new Int16Array(length);
  for (let index = 0; index < length; index += 1) {
    const start = Math.floor(index * ratio);
    const end = Math.min(samples.length, Math.floor((index + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let cursor = start; cursor < end; cursor += 1) {
      sum += samples[cursor] ?? 0;
      count += 1;
    }
    pcm[index] = floatSampleToInt16(count === 0 ? 0 : sum / count);
  }
  return pcm;
}

/**
 * Collects PCM and stops accepting samples after {@link MAX_RECORDING_MS}.
 * `toWav` wraps whatever was kept.
 */
export class PcmRecorder {
  private readonly parts: Int16Array[] = [];
  private startedAt: number | null = null;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxMs = MAX_RECORDING_MS,
    private readonly sampleRate = WAV_SAMPLE_RATE,
  ) {}

  /** Appends samples recorded at `at` milliseconds. Late samples are ignored. */
  push(samples: Int16Array, at = this.now()): void {
    if (this.startedAt === null) this.startedAt = at;
    if (at - this.startedAt >= this.maxMs) return;
    this.parts.push(samples);
  }

  /** Builds a WAV from the samples that were kept. */
  toWav(): Uint8Array {
    const total = this.parts.reduce((sum, part) => sum + part.length, 0);
    const pcm = new Int16Array(total);
    let offset = 0;
    for (const part of this.parts) {
      pcm.set(part, offset);
      offset += part.length;
    }
    return pcmToWav(pcm, this.sampleRate);
  }
}

/** One microphone take. `watchSilence` fires when VAD decides the speaker paused. */
export interface MicTake {
  stop(): Promise<string | null>;
  watchSilence?: (done: () => void) => void;
}

export interface LiveCapture {
  stop(): Promise<Uint8Array>;
}

/**
 * Starts microphone capture when the browser can provide it.
 * Returns null when `getUserMedia` or `AudioContext` is missing, so tests and
 * browsers without a microphone still run the rest of the loop.
 * `onSpeechEnd` runs once when the energy VAD hears a pause after speech,
 * or when nobody speaks.
 */
export async function startMicCapture(
  recorder: PcmRecorder,
  options: { onSpeechEnd?: () => void } = {},
): Promise<LiveCapture | null> {
  const devices = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  if (!devices?.getUserMedia || typeof AudioContext === 'undefined') return null;
  const stream = await devices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const context = new AudioContext();
  const source = [
    'class VlCaptureProcessor extends AudioWorkletProcessor {',
    '  process(inputs) {',
    '    const channel = inputs[0] && inputs[0][0];',
    '    if (channel) this.port.postMessage(channel);',
    '    return true;',
    '  }',
    '}',
    "registerProcessor('vl-capture', VlCaptureProcessor);",
  ].join('\n');
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  await context.audioWorklet.addModule(url);
  URL.revokeObjectURL(url);
  const node = new AudioWorkletNode(context, 'vl-capture');
  const media = context.createMediaStreamSource(stream);
  media.connect(node);
  const vad = new EnergyVad();
  let ended = false;
  node.port.onmessage = (event: MessageEvent<Float32Array>) => {
    const pcm = downsampleToPcm16(event.data, context.sampleRate);
    recorder.push(pcm);
    if (ended) return;
    if (vad.push(pcm) !== 'end') return;
    ended = true;
    options.onSpeechEnd?.();
  };
  return {
    async stop() {
      node.port.onmessage = null;
      node.disconnect();
      media.disconnect();
      for (const track of stream.getTracks()) track.stop();
      await context.close();
      return recorder.toWav();
    },
  };
}

function writeAscii(bytes: Uint8Array, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    bytes[offset + index] = text.charCodeAt(index);
  }
}
