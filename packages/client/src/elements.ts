import { chromeStrings, type ChromeLocale, type ConfirmCard } from '@voicelayer/core';
import { VlDevPanel } from './devpanel.js';

/** Visible state of `<vl-mic>`. */
export type MicState = 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking' | 'error';

/**
 * Microphone control. Press-and-hold stops on release. A short press latches until the next press.
 * Pressing the control cancels speech through `onCancelSpeech`.
 */
export class VlMic extends HTMLElement {
  locale: ChromeLocale = 'en';
  speechAvailable = true;
  onTranscript: ((text: string) => void) | null = null;
  onListen: ((active: boolean) => void) | null = null;
  onCancelSpeech: (() => void) | null = null;

  private readonly root: ShadowRoot;
  private readonly button: HTMLButtonElement;
  private readonly heard: HTMLElement;
  private readonly live: HTMLElement;
  private readonly status: HTMLElement;
  private readonly fallback: HTMLElement;
  private readonly input: HTMLInputElement;
  private state: MicState = 'idle';
  now: () => number = Date.now;
  private gesture: 'idle' | 'holding' | 'latched' = 'idle';
  private ignoreUp = false;
  private holdStarted = 0;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = [
      ':host { display: block; font: 1rem/1.4 system-ui, sans-serif; }',
      'button { font-size: 1.25rem; min-height: 3rem; }',
      '[data-live] { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }',
    ].join('\n');
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.heard = document.createElement('p');
    this.live = document.createElement('div');
    this.live.dataset['live'] = 'reply';
    this.live.setAttribute('aria-live', 'polite');
    this.status = document.createElement('p');
    this.fallback = document.createElement('div');
    this.input = document.createElement('input');
    this.input.type = 'text';
    const send = document.createElement('button');
    send.type = 'button';
    send.textContent = 'Send';
    send.addEventListener('click', () => this.submitInput());
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.submitInput();
    });
    this.fallback.append(this.input, send);
    this.fallback.hidden = true;
    this.button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      this.pointerDown();
    });
    this.button.addEventListener('pointerup', () => this.pointerUp());
    this.button.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      this.onCancelSpeech?.();
      if (this.gesture === 'latched') {
        this.gesture = 'idle';
        this.stop();
        return;
      }
      this.gesture = 'latched';
      this.start();
    });
    this.root.append(style, this.button, this.status, this.heard, this.live, this.fallback);
    this.render();
  }

  /** Updates the visible state and the button label. */
  setState(state: MicState): void {
    this.state = state;
    this.render();
  }

  /** Shows the heard caption. */
  setHeard(text: string): void {
    const strings = chromeStrings(this.locale);
    this.heard.textContent = `${strings.heard}: ${text}`;
  }

  /** Puts the reply in the live region. */
  setReply(text: string): void {
    this.live.textContent = text;
  }

  /** Shows or hides the text input used when recognition is missing. */
  setSpeechAvailable(available: boolean): void {
    this.speechAvailable = available;
    this.fallback.hidden = available;
  }

  /** Starts a latched take. Used by the conversation loop after the opening line. */
  listen(): void {
    this.onCancelSpeech?.();
    this.gesture = 'latched';
    this.start();
  }

  /** Leaves listening without treating the take as finished speech. */
  cancelListen(): void {
    const listening = this.state === 'listening' || this.gesture === 'holding' || this.gesture === 'latched';
    this.gesture = 'idle';
    this.ignoreUp = false;
    this.setState('idle');
    if (listening) this.onListen?.(false);
  }

  /** Clears latch and state without emitting `onListen`. */
  idle(): void {
    this.gesture = 'idle';
    this.ignoreUp = false;
    this.setState('idle');
  }

  /** Pointer down on the microphone button. */
  pointerDown(): void {
    this.onCancelSpeech?.();
    if (this.gesture === 'latched') {
      this.ignoreUp = true;
      this.gesture = 'idle';
      this.stop();
      return;
    }
    this.gesture = 'holding';
    this.holdStarted = this.now();
    this.start();
  }

  /** Pointer up on the microphone button. A short press stays listening. */
  pointerUp(): void {
    if (this.ignoreUp) {
      this.ignoreUp = false;
      return;
    }
    if (this.gesture !== 'holding') return;
    if (this.now() - this.holdStarted >= 250) {
      this.gesture = 'idle';
      this.stop();
      return;
    }
    this.gesture = 'latched';
  }

  /** Sends the fallback text input. */
  submitTyped(text: string): void {
    this.input.value = text;
    this.submitInput();
  }

  /** Current visible state. */
  get currentState(): MicState {
    return this.state;
  }

  /** Reply text currently in the live region. */
  get replyText(): string {
    return this.live.textContent ?? '';
  }

  private start(): void {
    this.setState('listening');
    this.onListen?.(true);
  }

  private stop(): void {
    this.setState('transcribing');
    this.onListen?.(false);
  }

  private submitInput(): void {
    const text = this.input.value.trim();
    if (text.length === 0) return;
    this.input.value = '';
    this.setHeard(text);
    this.onTranscript?.(text);
  }

  private render(): void {
    const strings = chromeStrings(this.locale);
    const listening = this.state === 'listening';
    this.button.textContent = listening ? strings.micStop : strings.micStart;
    this.button.setAttribute('aria-pressed', listening ? 'true' : 'false');
    this.status.textContent = this.state === 'listening' ? strings.listening : this.state;
  }
}

/**
 * Tap-confirmation dialog. Text nodes only. Closed shadow root.
 * Approve does nothing after `expiresAt`. Escape and Cancel reject before then.
 */
export class VlConfirm extends HTMLElement {
  locale: ChromeLocale = 'en';
  now: () => number = Date.now;
  onDecision: ((decision: 'approve' | 'reject') => void) | null = null;

  private readonly root: ShadowRoot;
  private readonly heading: HTMLElement;
  private readonly rows: HTMLElement;
  private readonly countdown: HTMLElement;
  private readonly approve: HTMLButtonElement;
  private readonly cancel: HTMLButtonElement;
  private readonly dialog: HTMLDialogElement;
  private expiresAt = 0;
  private expired = false;
  private timer = 0;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = [
      'dialog { font: 1.25rem/1.4 system-ui, sans-serif; }',
      'h2 { font-size: 1.5rem; margin: 0 0 0.5rem; }',
      'button { font-size: 1.25rem; min-height: 3rem; margin-right: 0.5rem; }',
    ].join('\n');
    this.dialog = document.createElement('dialog');
    this.dialog.setAttribute('aria-modal', 'true');
    this.heading = document.createElement('h2');
    this.rows = document.createElement('div');
    this.countdown = document.createElement('p');
    this.approve = document.createElement('button');
    this.approve.type = 'button';
    this.cancel = document.createElement('button');
    this.cancel.type = 'button';
    this.approve.addEventListener('click', () => this.activate('approve'));
    this.cancel.addEventListener('click', () => this.activate('cancel'));
    this.dialog.append(this.heading, this.rows, this.countdown, this.approve, this.cancel);
    this.root.append(style, this.dialog);
    this.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.activate('cancel');
        return;
      }
      if (event.key === 'Tab') this.trap(event);
    });
  }

  /**
   * Opens the card. `expiresAt` is an absolute timestamp in milliseconds.
   * HTML in the title or rows is rendered as text.
   */
  present(card: ConfirmCard, expiresAt: number): void {
    this.expiresAt = expiresAt;
    this.heading.textContent = card.title;
    this.rows.replaceChildren();
    for (const [label, value] of card.rows) {
      const row = document.createElement('p');
      const name = document.createElement('span');
      name.textContent = label;
      const shown = document.createElement('span');
      shown.textContent = value;
      row.append(name, document.createTextNode(': '), shown);
      this.rows.append(row);
    }
    this.paint();
    if (typeof this.dialog.showModal === 'function') {
      try {
        if (!this.dialog.open) this.dialog.showModal();
      } catch {
        this.dialog.setAttribute('open', '');
      }
    } else {
      this.dialog.setAttribute('open', '');
    }
    this.stopTimer();
    if (!this.expired) this.timer = window.setInterval(() => this.paint(), 250);
    try {
      (this.expired ? this.cancel : this.approve).focus();
    } catch {
      // The element may not be laid out yet.
    }
  }

  /** Text currently shown on the card, including markup characters as text. */
  renderedText(): string {
    return `${this.heading.textContent ?? ''}\n${this.rows.textContent ?? ''}`;
  }

  /** Closes the dialog and stops the countdown. */
  close(): void {
    this.stopTimer();
    if (typeof this.dialog.close === 'function' && this.dialog.open) this.dialog.close();
    this.dialog.removeAttribute('open');
  }

  /** Same path as the buttons. After expiry this only closes the dialog. */
  activate(decision: 'approve' | 'cancel'): void {
    if (this.expired) {
      this.close();
      return;
    }
    this.onDecision?.(decision === 'approve' ? 'approve' : 'reject');
    this.close();
  }

  private paint(): void {
    const strings = chromeStrings(this.locale);
    this.approve.textContent = strings.approve;
    this.cancel.textContent = strings.cancel;
    const remaining = this.expiresAt - this.now();
    this.expired = remaining <= 0;
    this.approve.disabled = this.expired;
    this.countdown.textContent = this.expired ? strings.expired : String(Math.ceil(remaining / 1000));
    if (this.expired) this.stopTimer();
  }

  private trap(event: KeyboardEvent): void {
    const buttons = [this.approve, this.cancel].filter((button) => !button.disabled);
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (!first || !last) return;
    const active = this.root.activeElement;
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  private stopTimer(): void {
    if (this.timer !== 0) window.clearInterval(this.timer);
    this.timer = 0;
  }

  /** Stops the countdown when the element leaves the document. */
  disconnectedCallback(): void {
    this.stopTimer();
  }
}

/** Registers `<vl-mic>` and `<vl-confirm>` once. */
export function defineVoiceElements(): void {
  if (typeof customElements === 'undefined') return;
  if (!customElements.get('vl-mic')) customElements.define('vl-mic', VlMic);
  if (!customElements.get('vl-confirm')) customElements.define('vl-confirm', VlConfirm);
  if (!customElements.get('vl-devpanel')) customElements.define('vl-devpanel', VlDevPanel);
}
