import { afterEach, describe, expect, it } from 'vitest';
import { defineVoiceElements, VlConfirm, VlMic } from './elements.js';

defineVoiceElements();

afterEach(() => {
  document.body.replaceChildren();
});

describe('vl-confirm', () => {
  it('renders card text without parsing markup and rejects from Escape', () => {
    const el = document.createElement('vl-confirm') as VlConfirm;
    document.body.append(el);
    const decisions: string[] = [];
    el.onDecision = (decision) => decisions.push(decision);
    el.present({ title: 'Check <img src=x>', rows: [['Item', '<b>one</b>']] }, Date.now() + 60_000);
    expect(el.shadowRoot).toBeNull();
    expect(el.renderedText()).toContain('Check <img src=x>');
    expect(el.renderedText()).toContain('<b>one</b>');
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(decisions).toEqual(['reject']);
    el.remove();
  });

  it('does not approve after the countdown has expired', () => {
    const el = document.createElement('vl-confirm') as VlConfirm;
    document.body.append(el);
    const decisions: string[] = [];
    el.onDecision = (decision) => decisions.push(decision);
    el.now = () => 5_000;
    el.present({ title: 'Check', rows: [] }, 1_000);
    el.activate('approve');
    el.activate('cancel');
    expect(decisions).toEqual([]);
    el.remove();
  });
});

describe('vl-mic', () => {
  it('latches a short press, stops a hold, and accepts typed text', () => {
    const el = document.createElement('vl-mic') as VlMic;
    document.body.append(el);
    let now = 0;
    el.now = () => now;
    const heard: string[] = [];
    el.onTranscript = (text) => heard.push(text);
    el.pointerDown();
    expect(el.currentState).toBe('listening');
    now = 100;
    el.pointerUp();
    expect(el.currentState).toBe('listening');
    el.pointerDown();
    expect(el.currentState).toBe('transcribing');
    el.pointerUp();
    expect(el.currentState).toBe('transcribing');

    el.pointerDown();
    now = 400;
    el.pointerUp();
    expect(el.currentState).toBe('transcribing');

    el.setSpeechAvailable(false);
    el.submitTyped('hello there');
    expect(heard).toEqual(['hello there']);
    el.remove();
  });
});
