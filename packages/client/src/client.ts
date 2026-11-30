import { chromeStrings, type ActionManifest, type ChromeLocale, type SessionResponse, type TurnStep } from '@voicelayer/core';
import { cardForConfirm, createClientContext, executeVoiceCall, type ClientHandler, type ExecutionOutcome } from './executor.js';
import { VlDevPanel } from './devpanel.js';
import { defineVoiceElements, VlConfirm, VlMic } from './elements.js';
import { createWebSpeech, type SpeechToText } from './speech.js';
import { createRemoteSpeech, createSpeechSynthesis, type RemoteSpeech, type TextToSpeech } from './tts.js';
import { VoiceTransport, type PostedResult } from './transport.js';
import { encodeBase64, PcmRecorder, startMicCapture, type MicTake } from './wav.js';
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
  capture?: () => Promise<MicTake | null>;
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
  /** Unlocks playback during the click that will speak. */
  prepareSpeech(): void;
  /** Speaks a line and resolves when it finishes or is cancelled. */
  speak(text: string): Promise<void>;
  /** Speaks an opening line, then listens until VAD hears a pause. */
  beginTalk(opening?: string): Promise<void>;
  /** Stops the conversation without sending the current take. */
  endTalk(): void;
  isTalking(): boolean;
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
  const fetchImpl = config.fetch ?? fetch.bind(globalThis);
  const transport = new VoiceTransport(config.endpoint, fetchImpl);
  const speech = config.speech ?? createWebSpeech();
  let lastWav: string | null = null;
  const remote: RemoteSpeech | null = config.speaker
    ? null
    : createRemoteSpeech({
        fallback: createSpeechSynthesis(),
        fetchPcm: async (text, spokenLanguage) => {
          lastWav = null;
          if (!(await ensureSession()) || !session?.capabilities.llm) return null;
          const body = await transport.speak(text, spokenLanguage);
          if (body && 'kind' in body && body.kind === 'pcm') return { stream: body.stream, sampleRate: body.sampleRate };
          if (body && 'kind' in body && body.kind === 'wav') lastWav = body.audioBase64;
          return null;
        },
        fetchAudio: async (text, spokenLanguage) => {
          if (lastWav) return lastWav;
          if (!(await ensureSession()) || !session?.capabilities.llm) return null;
          const body = await transport.speak(text, spokenLanguage);
          return body && 'kind' in body && body.kind === 'wav' ? body.audioBase64 : null;
        },
      });
  const speaker: TextToSpeech = config.speaker ?? remote ?? createSpeechSynthesis();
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
  let opening: Promise<void> = Promise.resolve();
  let active: { kind: 'sarvam' | 'wispr' | 'browser'; capture: MicTake | null } | null = null;
  let inTalk = false;
  let discarded = false;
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

  let heardThisTake = false;
  speech.onResult((transcript, detected) => {
    heardThisTake = true;
    mic?.setHeard(transcript);
    mic?.setState('transcribing');
    void submitTranscript(transcript, detected);
  });
  speech.onError(() => showError('I did not catch that. Please try again.'));
  speech.onEnd(() => {
    if (!heardThisTake && mic?.currentState === 'transcribing') {
      showError('I did not catch that. Please try again.');
    }
  });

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
    try {
      if (!(await ensureSession())) return;
    if (pending?.require === 'voice') {
      const answer = classifyConfirmation(transcript);
      if (answer === 'unclear') {
        mic?.setReply(REASK[locale]);
        mic?.setState('speaking');
        await utter(REASK[locale], language);
        mic?.setState('idle');
        if (inTalk) queueListen(true);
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
    } catch {
      showError('The assistant is unavailable. Please try again.');
    }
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
      if (step.intent.require === 'voice') {
        // Ask out loud, then really open the microphone for the answer. Setting the
        // 'listening' state alone never started a capture, so the spoken yes was lost.
        const ask = card.title ? `${card.title}. ${REASK[locale]}` : REASK[locale];
        mic?.setReply(ask);
        mic?.setState('speaking');
        await utter(ask, language);
        mic?.setState('idle');
        if (inTalk) queueListen(true);
      } else {
        mic?.setState('idle');
      }
      return;
    }
    if (step.type === 'reply') {
      pending = null;
      lastPrompt = step.text;
      mic?.setReply(step.text);
      mic?.setState('speaking');
      await utter(step.text, step.lang);
      if (inTalk) queueListen();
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
    if (inTalk) queueListen();
  }

  async function utter(text: string, lang: string): Promise<void> {
    if (remote) {
      await remote.speakAndWait(text, lang);
      return;
    }
    speaker.speak(text, lang);
  }

  /** In hands-free mode, listen again. A pending voice confirmation may listen for its yes or no; a tap confirmation may not. */
  function queueListen(forVoiceAnswer = false): void {
    window.setTimeout(() => {
      if (!inTalk) return;
      if (pending && !(forVoiceAnswer && pending.require === 'voice')) return;
      if (mic?.currentState === 'listening' || mic?.currentState === 'transcribing') return;
      mic?.listen();
    }, 280);
  }

  async function startListening(): Promise<void> {
    const token = ++listenGen;
    const modePromise = chooseMode();
    const capturePromise = openCapture();
    opening = (async () => {
      const [mode, opened] = await Promise.all([modePromise, capturePromise]);
      if (token !== listenGen) {
        await opened?.stop();
        return;
      }
      if ((mode === 'sarvam' || mode === 'wispr') && opened) {
        active = { kind: mode, capture: opened };
        return;
      }
      await opened?.stop();
      if (token !== listenGen) return;
      if (mode !== 'sarvam') noteFallback();
      heardThisTake = false;
      speech.start(language);
      active = { kind: 'browser', capture: null };
    })();
  }

  async function stopListening(): Promise<void> {
    const token = listenGen;
    await opening;
    if (token !== listenGen) return;
    listenGen += 1;
    const current = active;
    active = null;
    if (discarded) {
      discarded = false;
      await current?.capture?.stop();
      return;
    }
    if (!current || current.kind === 'browser' || !current.capture) {
      speech.stop();
      scheduleUnstick();
      return;
    }
    const audio = await current.capture.stop();
    if (!audio) {
      showError('I did not catch that. Please try again.');
      return;
    }
    if (current.kind === 'sarvam') {
      if (audio.length < 120) {
        showError('I did not catch that. Please try again.');
        return;
      }
      await transcribeWithSarvam(audio);
      return;
    }
    if (accessToken.length === 0) {
      showError('I did not catch that. Please try again.');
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
      showError('I did not catch that. Please try again.');
      return;
    }
    mic?.setHeard(transcript.text);
    await submitTranscript(transcript.text, transcript.detectedLanguage || language);
  }

  async function transcribeWithSarvam(audio: string): Promise<void> {
    mic?.setState('thinking');
    try {
      const transcript = await transport.transcribe(audio);
      if (!transcript || !('detectedLanguage' in transcript) || transcript.text.trim().length === 0) {
        const message =
          transcript && 'message' in transcript && typeof transcript.message === 'string'
            ? transcript.message
            : 'I did not catch that. Please try again.';
        showError(message);
        return;
      }
      mic?.setHeard(transcript.text);
      await submitTranscript(transcript.text, transcript.detectedLanguage || language);
    } catch {
      showError('I did not catch that. Please try again.');
    }
  }

  function scheduleUnstick(): void {
    const token = listenGen;
    window.setTimeout(() => {
      if (token !== listenGen) return;
      if (mic?.currentState === 'transcribing') showError('I did not catch that. Please try again.');
    }, 8_000);
  }

  async function chooseMode(): Promise<'sarvam' | 'wispr' | 'browser'> {
    if (!(await ensureSession())) return 'browser';
    if (session?.capabilities.llm) return 'sarvam';
    if (!session?.capabilities.wispr) {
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

  function endUtterance(): void {
    if (mic?.currentState === 'listening') mic.pointerDown();
  }

  async function openCapture(): Promise<MicTake | null> {
    try {
      if (config.capture) {
        const take = await config.capture();
        take?.watchSilence?.(endUtterance);
        return take;
      }
      const recorder = new PcmRecorder(clock);
      const live = await startMicCapture(recorder, { onSpeechEnd: endUtterance });
      if (!live) return null;
      return { async stop() { return encodeBase64(await live.stop()); } };
    } catch {
      return null;
    }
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
    prepareSpeech() {
      remote?.prime();
    },
    speak(text: string) {
      if (remote) return remote.speakAndWait(text, language);
      speaker.speak(text, language);
      return Promise.resolve();
    },
    async beginTalk(opening) {
      inTalk = true;
      discarded = false;
      remote?.prime();
      if (opening && opening.trim().length > 0) {
        mic?.setReply(opening);
        mic?.setState('speaking');
        await utter(opening, language);
      }
      if (!inTalk) return;
      queueListen();
    },
    endTalk() {
      inTalk = false;
      discarded = true;
      listenGen += 1;
      speaker.cancel();
      remote?.cancel();
      const current = active;
      active = null;
      void current?.capture?.stop();
      mic?.idle();
    },
    isTalking() {
      return inTalk;
    },
    approve: () => decide('approve'),
    reject: () => decide('reject'),
    destroy() {
      inTalk = false;
      discarded = true;
      listenGen += 1;
      window.removeEventListener('keydown', onKey);
      if (pollTimer !== 0) window.clearInterval(pollTimer);
      forms.detach();
      speaker.cancel();
      speech.stop();
      void active?.capture?.stop();
      active = null;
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
