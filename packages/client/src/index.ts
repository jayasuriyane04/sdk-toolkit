/**
 * VoiceLayer browser client.
 * Transport, confirmation, microphone, and speech adapters. No secrets live here.
 */
import { initVoiceScripts } from './auto.js';

export const packageName = '@voicelayer/client' as const;

export { createVoiceClient, type VoiceClient, type VoiceClientConfig } from './client.js';
export {
  cardForConfirm,
  createClientContext,
  executeVoiceCall,
  grantRequired,
  type ClientContext,
  type ClientHandler,
  type ExecutionOutcome,
} from './executor.js';
export { defineVoiceElements, VlConfirm, VlMic, type MicState } from './elements.js';
export { createWebSpeech, speechLocale, type RecognitionLike, type SpeechToText } from './speech.js';
export {
  createRemoteSpeech,
  createSpeechSynthesis,
  groupDigitRuns,
  type RemoteSpeech,
  type SpeechOutput,
  type SynthLike,
  type TextToSpeech,
} from './tts.js';
export { VoiceTransport, type PostedResult } from './transport.js';
export {
  downsampleToPcm16,
  encodeBase64,
  floatToPcm16,
  MAX_RECORDING_MS,
  pcmToWav,
  PcmRecorder,
  startMicCapture,
  WAV_SAMPLE_RATE,
  type LiveCapture,
  type MicTake,
} from './wav.js';
export { DEFAULT_VAD, EnergyVad, type VadOptions } from './vad.js';
export { classifyConfirmation, type ConfirmationAnswer } from './yesno.js';
export { initVoiceFromScript, initVoiceScripts } from './auto.js';
export {
  streamWispr,
  wavPackets,
  wisprSocketUrl,
  WISPR_CLIENT_WS,
  WISPR_PACKET_SAMPLES,
  type WisprSocket,
  type WisprSocketFactory,
} from './wispr-ws.js';

if (typeof document !== 'undefined') {
  queueMicrotask(() => {
    initVoiceScripts();
  });
}
