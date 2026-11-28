import { chromeStrings, type ActionManifest, type ChromeLocale, type SessionResponse, type TurnStep } from '@voicelayer/core';
import { cardForConfirm, createClientContext, executeVoiceCall, type ClientHandler, type ExecutionOutcome } from './executor.js';
import { VlDevPanel } from './devpanel.js';
import { defineVoiceElements, VlConfirm, VlMic } from './elements.js';
import { createWebSpeech, type SpeechToText } from './speech.js';
import { createSpeechSynthesis, type TextToSpeech } from './tts.js';
import { VoiceTransport, type PostedResult } from './transport.js';
import { encodeBase64, PcmRecorder, startMicCapture } from './wav.js';
import { builtinFormAction, createFormController } from './forms.js';
import { sessionIdFromToken, transcribeWispr, wisprContext } from './wispr.js';
import { streamWispr, type WisprSocketFactory } from './wispr-ws.js';
import { classifyConfirmation } from './yesno.js';

const REASK: Record<ChromeLocale, string> = {
  en: 'Please say yes or no.',
  hi: 'कृपया हाँ या नहीं कहें।',
  ta: 'ஆம் அல்லது இல்லை என்று சொல்லுங்கள்.',
};

/** Options for {@link createVoiceClient}. Form scanning and the dev panel arrive in later milestones. */
export interface VoiceClientConfig {
  endpoint: string;
  actions: ActionManifest;
  handlers?: Record<string, ClientHandler | undefined>;
  languages?: readonly string[];
  /** Stored until form scanning is connected. */
  forms?: 'opt-in' | 'all' | 'off';
  formLanguage?: string;
  /** Stored until the dev panel is connected. */
  devPanel?: boolean;
  onUI?: (payload: unknown) => void;
  fetch?: typeof fetch;
  locale?: ChromeLocale;
  language?: string;
  clock?: () => number;
  speech?: SpeechToText;
  speaker?: TextToSpeech;
  /** Starts a WAV capture. Tests pass a fake. The default uses the microphone when the browser has one. */
  capture?: () => Promise<{ stop(): Promise<string | null> } | null>;
  /** Fetch used for Wispr transcription. Defaults to global `fetch`. */
  wisprFetch?: typeof fetch;
  /** WebSocket constructor for Wispr streaming. Defaults to the browser socket. */
  wisprSocket?: WisprSocketFactory;
}

/** Browser entry point. The model never approves an action. This loop does. */
export interface VoiceClient {
  mount(target: string | HTMLElement): void;
  setScope(scope: string): void;
  /** Reserved for form undo. It is a no-op until form fills are recorded. */
  undo(): void;
  submitTranscript(transcript: string, detectedLanguage?: string): Promise<void>;
  approve(): Promise<void>;
  reject(): Promise<void>;
  destroy(): void;
}

interface PendingConfirm {
  intentId: string;
  require: 'tap' | 'voice';
  expiresAt: number;
}

/**
 * Creates the browser voice loop.
 * Grants are checked before client handlers run. Voice yes/no is classified locally.
 */
export function createVoiceClient(config: VoiceClientConfig): VoiceClient {
  defineVoiceElements();
  const fetchImpl = config.fetch ?? fetch;
  const transport = new VoiceTransport(config.endpoint, fetchImpl);
  const speech = config.speech ?? createWebSpeech();
  const speaker = config.speaker ?? createSpeechSynthesis();
  const forms = createFormController(() => config.forms ?? 'opt-in');
  const clock = config.clock ?? Date.now;
  const ctx = createClientContext();
  const locale = config.locale ?? 'en';
  const language = config.language ?? config.languages?.[0] ?? 'en';
  let scope = '';
  let session: SessionResponse | null = null;
  let pending: PendingConfirm | null = null;
  let mic: VlMic | null = null;
  let confirmEl: VlConfirm | null = null;
  const ran = new Map<string, ExecutionOutcome>();
  let steps = 0;
  let lastPrompt = '';
  let accessToken = '';
  let tokenExp = 0;
  let listenGen = 0;
  let capture: { stop(): Promise<string | null> } | null = null;
  let fallbackNoted = false;
  let panel: VlDevPanel | null = null;
  let panelOn = config.devPanel === true;
  let pollTimer = 0;

  const onKey = (event: KeyboardEvent) => {
    if (!event.ctrlKey || !event.shiftKey || event.key.toLowerCase() !== 'v') return;
    event.preventDefault();
    panelOn = !panelOn;
    syncPanel();
  };
  window.addEventListener('keydown', onKey);

  speech.onResult((transcript, detected) => {
    mic?.setHeard(transcript);
    mic?.setState('transcribing');
    void submitTranscript(transcript, detected);
  });
  speech.onError(() => mic?.setState('error'));

  async function ensureSession(): Promise<boolean> {
    if (session) return true;
    const body = await transport.session();
    if (!isSession(body)) {
      showError(stepMessage(body));
      return false;
    }
    session = body;
    transport.setToken(body.sessionToken);
    return true;
  }

  async function submitTranscript(transcript: string, detectedLanguage = language): Promise<void> {
    steps = 0;
    if (!(await ensureSession())) return;
    if (pending?.require === 'voice') {
      const answer = classifyConfirmation(transcript);
      if (answer === 'unclear') {
        mic?.setReply(REASK[locale]);
        mic?.setState('listening');
        return;
      }
      if (clock() >= pending.expiresAt) {
        pending = null;
        confirmEl?.close();
        return;
      }
      const decision = answer === 'yes' ? 'approve' : 'reject';
      const intentId = pending.intentId;
      pending = null;
      confirmEl?.close();
      await finish(await transport.confirm({ intentId, decision }));
      return;
    }
    if (pending?.require === 'tap') return;
    mic?.setState('thinking');
    const step = await transport.turn({
      transcript,
      detectedLanguage,
      scope,
      forms: forms.snapshots(),
    });
    await finish(step);
  }

  async function finish(step: TurnStep): Promise<void> {
    steps += 1;
    if (steps > 12) {
      showError('The turn took too many steps.');
      return;
    }
    if (step.type !== 'error') deliverUi(step.ui);
    if (step.type === 'execute') {
      const results: PostedResult[] = [];
      for (const call of step.calls) {
        const cached = ran.get(call.callId);
        const outcome =
          cached ??
          (await executeVoiceCall(
            call,
            config.actions[call.action] ?? builtinFormAction(call.action),
            handlerFor(call.action),
            ctx,
          ));
        if (!cached) {
          ran.set(call.callId, outcome);
          if (outcome.ui !== undefined) config.onUI?.(outcome.ui);
        }
        const posted: PostedResult = { callId: call.callId, ok: outcome.ok };
        if (outcome.model !== undefined) posted.model = outcome.model;
        if (outcome.error !== undefined) posted.error = outcome.error;
        results.push(posted);
      }
      await finish(await transport.results({ turnId: step.turnId, results }));
      return;
    }
    if (step.type === 'confirm') {
      const action = config.actions[step.intent.action];
      const card = await cardForConfirm(action, config.handlers?.[step.intent.action], step.intent.args, step.intent.card, ctx);
      pending = { intentId: step.intent.intentId, require: step.intent.require, expiresAt: step.intent.expiresAt };
      const dialog = ensureConfirm();
      dialog.now = clock;
      dialog.locale = locale;
      dialog.present(card, step.intent.expiresAt);
      mic?.setState('listening');
      return;
    }
    if (step.type === 'reply') {
      pending = null;
      lastPrompt = step.text;
      mic?.setReply(step.text);
      mic?.setState('speaking');
      speaker.speak(step.text, step.lang);
      return;
    }
    pending = null;
    showError(step.message);
  }

  async function decide(decision: 'approve' | 'reject'): Promise<void> {
    if (!pending) return;
    steps = 0;
    if (clock() >= pending.expiresAt) {
      pending = null;
      confirmEl?.close();
      return;
    }
    const intentId = pending.intentId;
    pending = null;
    confirmEl?.close();
    await finish(await transport.confirm({ intentId, decision }));
  }

  function ensureConfirm(): VlConfirm {
    if (!confirmEl) {
      confirmEl = document.createElement('vl-confirm') as VlConfirm;
      confirmEl.onDecision = (decision) => {
        void decide(decision);
      };
      document.body.append(confirmEl);
    }
    return confirmEl;
  }

  function deliverUi(ui: unknown[] | undefined): void {
    if (!ui) return;
    for (const payload of ui) config.onUI?.(payload);
  }

  function showError(message: string): void {
    mic?.setReply(message);
    mic?.setState('error');
  }

  async function startListening(): Promise<void> {
    const generation = ++listenGen;
    const mode = await chooseMode();
    if (generation !== listenGen) return;
    if (mode === 'wispr') {
      capture = await openCapture();
      if (generation !== listenGen) {
        const dropped = capture;
        capture = null;
        await dropped?.stop();
        return;
      }
      if (capture) return;
      noteFallback();
    }
    speech.start(language);
  }

  async function stopListening(): Promise<void> {
    listenGen += 1;
    const current = capture;
    capture = null;
    if (!current) {
      speech.stop();
      return;
    }
    const audio = await current.stop();
    if (!audio || accessToken.length === 0) {
      mic?.setState('error');
      return;
    }
    const context = wisprContext({
      appName: session?.app.name ?? '',
      sessionId: sessionIdFromToken(session?.sessionToken ?? ''),
      dictionary: dictionaryWords(),
      ...(lastPrompt.length > 0 ? { lastPrompt } : {}),
    });
    const streamed = await streamWispr({
      audioBase64: audio,
      language,
      languages: config.languages ?? ['hi', 'ta', 'en'],
      accessToken,
      context,
      ...(config.wisprSocket ? { socket: config.wisprSocket } : {}),
    });
    const transcript = streamed ?? (await transcribeWispr({
      audioBase64: audio,
      language,
      languages: config.languages ?? ['hi', 'ta', 'en'],
      accessToken,
      context,
      ...(config.wisprFetch ? { fetchImpl: config.wisprFetch } : {}),
    }));
    if (!transcript) {
      mic?.setState('error');
      return;
    }
    mic?.setHeard(transcript.text);
    await submitTranscript(transcript.text, transcript.detectedLanguage || language);
  }

  async function chooseMode(): Promise<'wispr' | 'browser'> {
    if (!(await ensureSession()) || !session?.capabilities.wispr) {
      noteFallback();
      return 'browser';
    }
    if (accessToken.length > 0 && clock() < tokenExp) return 'wispr';
    const minted = await transport.sttToken();
    if (!minted || !('accessToken' in minted)) {
      noteFallback();
      return 'browser';
    }
    accessToken = minted.accessToken;
    tokenExp = clock() + minted.expiresIn * 1000;
    return 'wispr';
  }

  function noteFallback(): void {
    if (fallbackNoted) return;
    fallbackNoted = true;
    mic?.setReply(chromeStrings(locale).wisprFallback);
  }

  function dictionaryWords(): string[] {
    const words = [...(session?.app.vocabulary ?? [])];
    for (const [name, action] of Object.entries(config.actions)) {
      words.push(name, action.description);
    }
    return words;
  }

  function syncPanel(): void {
    if (!panelOn) {
      if (pollTimer !== 0) window.clearInterval(pollTimer);
      pollTimer = 0;
      if (panel) panel.hidden = true;
      return;
    }
    if (!panel) {
      panel = document.createElement('vl-devpanel') as VlDevPanel;
      document.body.append(panel);
    }
    panel.hidden = false;
    void pollEvents();
    if (pollTimer === 0) pollTimer = window.setInterval(() => void pollEvents(), 1000);
  }

  async function pollEvents(): Promise<void> {
    if (!panelOn || !session) return;
    const body = await transport.events();
    if (Array.isArray(body.events)) panel?.show(body.events);
  }

  function handlerFor(name: string): ClientHandler | undefined {
    if (name === 'form_fill') return (args) => forms.fill(args);
    if (name === 'form_review') {
      return (args) => {
        const reviewed = forms.review(args);
        if (reviewed.spoken.length > 0) speaker.speakReadback(reviewed.spoken, config.formLanguage ?? language);
        return reviewed.model === undefined ? {} : { model: reviewed.model };
      };
    }
    return config.handlers?.[name];
  }

  async function openCapture(): Promise<{ stop(): Promise<string | null> } | null> {
    if (config.capture) return config.capture();
    const recorder = new PcmRecorder(clock);
    const live = await startMicCapture(recorder);
    if (!live) return null;
    return { async stop() { return encodeBase64(await live.stop()); } };
  }

  return {
    mount(target: string | HTMLElement) {
      forms.attach(document);
      syncPanel();
      const host = typeof target === 'string' ? document.querySelector(target) : target;
      if (!host) throw new Error('Voice mount target was not found');
      const element = document.createElement('vl-mic') as VlMic;
      element.locale = locale;
      element.setSpeechAvailable(speech.available);
      element.onCancelSpeech = () => speaker.cancel();
      element.onListen = (active) => {
        speaker.cancel();
        if (active) void startListening();
        else void stopListening();
      };
      element.onTranscript = (text) => {
        void submitTranscript(text);
      };
      host.append(element);
      mic = element;
    },
    setScope(next: string) {
      scope = next;
    },
    undo() {
      forms.undo();
    },
    submitTranscript,
    approve: () => decide('approve'),
    reject: () => decide('reject'),
    destroy() {
      listenGen += 1;
      window.removeEventListener('keydown', onKey);
      if (pollTimer !== 0) window.clearInterval(pollTimer);
      forms.detach();
      speaker.cancel();
      speech.stop();
      void capture?.stop();
      capture = null;
      mic?.remove();
      confirmEl?.close();
      confirmEl?.remove();
      panel?.remove();
      mic = null;
      confirmEl = null;
      panel = null;
    },
  };
}

function isSession(value: SessionResponse | TurnStep): value is SessionResponse {
  return 'sessionToken' in value && typeof value.sessionToken === 'string';
}

function stepMessage(step: TurnStep): string {
  return step.type === 'error' ? step.message : 'The session could not be opened.';
}
