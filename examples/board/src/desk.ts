import type { VoiceClient } from '@voicelayer/client';

/** The floating desk any department page can mount. The page keeps its own layout. */
export interface DeskController {
  open(): void;
  addLine(who: 'you' | 'desk', text: string): void;
  setStatus(text: string): void;
}

export function mountBillDesk(options: {
  voice: VoiceClient;
  greeting: (now?: Date) => string;
  onReply?: (text: string) => void;
  onOpen?: () => void;
  kicker?: string;
  idle?: string;
}): DeskController {
  ensureDesk(options.kicker ?? 'Bill desk', options.idle ?? 'Tap the microphone. The counter will hear you.');
  const button = document.getElementById('desk-mic');
  if (!(button instanceof HTMLButtonElement)) {
    return { open() {}, addLine() {}, setStatus() {} };
  }
  let lastState = 'idle';
  let lastReply = '';
  button.onclick = () => {
    const mic = counterMic();
    options.voice.prepareSpeech();
    openDesk();
    options.onOpen?.();
    if (mic?.currentState === 'listening') {
      mic.pointerDown();
      return;
    }
    if (options.voice.isTalking()) {
      options.voice.endTalk();
      setStatus(options.idle ?? 'Tap the microphone. The counter will hear you.');
      return;
    }
    void options.voice.beginTalk(options.greeting());
  };
  window.setInterval(() => {
    const mic = counterMic();
    if (!mic) return;
    const state = mic.currentState;
    const talking = options.voice.isTalking();
    button.classList.toggle(
      'live',
      talking && (state === 'listening' || state === 'speaking' || state === 'thinking' || state === 'transcribing'),
    );
    button.setAttribute('aria-pressed', state === 'listening' ? 'true' : 'false');
    if (state === lastState && mic.replyText === lastReply) return;
    if (state !== lastState) {
      lastState = state;
      if (state === 'listening') setStatus('Speak, then pause. The counter will answer.');
      else if (state === 'transcribing') setStatus('Writing down what you said');
      else if (state === 'thinking') setStatus('Looking that up');
      else if (state === 'speaking') setStatus('The counter is speaking');
      else if (state === 'error') setStatus('The counter could not hear that. Speak again.');
      else if (talking) setStatus('Speak, then pause. The counter will answer.');
      else setStatus(options.idle ?? 'Tap the microphone. The counter will hear you.');
    }
    if (mic.replyText.length > 0 && mic.replyText !== lastReply) {
      lastReply = mic.replyText;
      addLine('desk', mic.replyText);
      options.onReply?.(mic.replyText);
    }
  }, 200);
  return { open: openDesk, addLine, setStatus };
}

function counterMic(): (HTMLElement & { pointerDown(): void; currentState: string; replyText: string }) | null {
  const node = document.querySelector('vl-mic');
  return node instanceof HTMLElement
    ? (node as HTMLElement & { pointerDown(): void; currentState: string; replyText: string })
    : null;
}

function openDesk(): void {
  document.body.classList.add('desk-open');
  const log = document.getElementById('desk-log');
  if (log) log.hidden = false;
}

function addLine(who: 'you' | 'desk', text: string): void {
  const log = document.getElementById('desk-log');
  if (!log || text.trim().length === 0) return;
  openDesk();
  const line = document.createElement('p');
  line.className = who;
  const label = document.createElement('span');
  label.textContent = who === 'you' ? 'You' : 'Bill desk';
  const body = document.createElement('span');
  body.textContent = text;
  line.append(label, body);
  log.append(line);
  log.scrollTop = log.scrollHeight;
}

function setStatus(text: string): void {
  const status = document.getElementById('desk-status');
  if (status) status.textContent = text;
}

function ensureDesk(kicker: string, idle: string): void {
  if (!document.getElementById('voice-mic')) {
    const host = document.createElement('div');
    host.id = 'voice-mic';
    document.body.append(host);
  }
  if (document.getElementById('desk')) return;
  if (!document.getElementById('desk-style')) {
    const style = document.createElement('style');
    style.id = 'desk-style';
    style.textContent = DESK_CSS;
    document.head.append(style);
  }
  const aside = document.createElement('aside');
  aside.className = 'desk';
  aside.id = 'desk';
  aside.innerHTML = `
    <div class="desk-head">
      <button type="button" id="desk-mic" class="desk-mic" aria-pressed="false">
        <span class="mic-glyph" aria-hidden="true"></span>
        <span class="sr">Talk to the bill desk</span>
      </button>
      <div>
        <p class="desk-kicker"></p>
        <p id="desk-status"></p>
      </div>
    </div>
    <div id="desk-log" class="desk-log" hidden></div>`;
  const title = aside.querySelector('.desk-kicker');
  const status = aside.querySelector('#desk-status');
  if (title) title.textContent = kicker;
  if (status) status.textContent = idle;
  document.body.append(aside);
}

const DESK_CSS = `
#voice-mic { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.desk { position: fixed; right: 20px; bottom: 20px; z-index: 30; width: min(400px, calc(100vw - 24px)); display: flex; flex-direction: column; gap: 12px; background: #06284a; color: #f7fbff; border: 1px solid #e0b33a; padding: 14px; max-height: min(420px, calc(100vh - 24px)); font: 17px/1.45 "Source Sans 3", sans-serif; }
.desk-head { display: flex; gap: 14px; align-items: center; flex: 0 0 auto; min-height: 76px; }
.desk-head > div { flex: 1 1 auto; min-width: 0; }
.desk-kicker { margin: 0; color: #e0b33a; font-family: "Source Serif 4", serif; font-size: 1.15rem; }
#desk-status { margin: 4px 0 0; color: #d5e4f5; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.desk-mic { box-sizing: border-box; flex: 0 0 76px; width: 76px; height: 76px; min-width: 76px; min-height: 76px; max-width: 76px; max-height: 76px; padding: 0; margin: 0; border-radius: 50%; border: 3px solid #e0b33a; background: #0b3f73; display: grid; place-items: center; line-height: 0; color: #fff; cursor: pointer; }
.desk-mic.live { box-shadow: 0 0 0 8px rgba(224, 179, 58, 0.35); }
.mic-glyph { width: 16px; height: 24px; border: 2px solid #fff; border-radius: 9px; position: relative; }
.mic-glyph::before, .mic-glyph::after { content: ""; position: absolute; left: 50%; transform: translateX(-50%); }
.mic-glyph::before { bottom: -9px; width: 22px; height: 10px; border: 2px solid #fff; border-top: 0; border-radius: 0 0 12px 12px; }
.mic-glyph::after { bottom: -14px; width: 2px; height: 6px; background: #fff; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.desk-log { margin: 0; flex: 1 1 auto; min-height: 0; max-height: 160px; overflow: auto; display: flex; flex-direction: column; gap: 8px; }
.desk-log p { margin: 0; }
.desk-log span { display: block; font-size: 0.78rem; color: #f0d48a; }
.desk-log .you span { color: #d5e4f5; }
body.desk-open { padding-bottom: 140px; }
@media (max-width: 800px) { .desk { right: 12px; left: 12px; width: auto; } }
`;
