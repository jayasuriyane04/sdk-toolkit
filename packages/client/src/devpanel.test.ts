import type { AuditEvent } from '@voicelayer/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createVoiceClient, type VoiceClient } from './client.js';
import { policyColor, VlDevPanel } from './devpanel.js';
import { defineVoiceElements } from './elements.js';

defineVoiceElements();

afterEach(() => {
  document.body.replaceChildren();
});

describe('vl-devpanel', () => {
  it('shows audit fields as text and colors policy decisions', () => {
    const el = document.createElement('vl-devpanel') as VlDevPanel;
    document.body.append(el);
    const events: AuditEvent[] = [
      { ts: 1, sessionId: 's', type: 'turn', redactedText: 'hello <b>there</b>' },
      { ts: 2, sessionId: 's', type: 'policy', action: 'list_items' },
      { ts: 3, sessionId: 's', type: 'policy', action: 'submit_request', reason: 'CONFIRM_REQUIRED' },
      { ts: 4, sessionId: 's', type: 'policy', action: 'submit_request', reason: 'OUT_OF_SCOPE' },
      { ts: 5, sessionId: 's', type: 'grant', intentId: 'int-1', action: 'submit_request' },
      { ts: 6, sessionId: 's', type: 'result', action: 'list_items', latencyMs: { stt: 4, llm: 5, action: 6 } },
    ];
    el.show(events);
    expect(el.shadowRoot).toBeNull();
    expect(el.innerHTML).toBe('');
    expect(el.renderedText()).toContain('hello <b>there</b>');
    expect(el.renderedText()).toContain('allow');
    expect(el.renderedText()).toContain('int-1');
    expect(el.renderedText()).toContain('stt 4 llm 5 action 6');
    expect(el.rowColors()).toEqual(['', 'green', 'rgb(180, 83, 9)', 'rgb(185, 28, 28)', '', '']);
    expect(policyColor(undefined)).toBe('green');
    expect(policyColor('CONFIRM_REQUIRED')).toBe('#b45309');
    expect(policyColor('OUT_OF_SCOPE')).toBe('#b91c1c');
    el.remove();
  });
});

describe('dev panel toggle', () => {
  let voice: VoiceClient | undefined;

  afterEach(() => {
    voice?.destroy();
  });

  it('polls this session after Ctrl+Shift+V', async () => {
    let eventCalls = 0;
    voice = createVoiceClient({
      endpoint: 'http://localhost/api/voice',
      actions: {},
      speech: silent(),
      speaker: silentSpeaker(),
      fetch: async (input) => {
        const url = String(input);
        if (url.endsWith('/session')) {
          return json({
            sessionToken: 'tok.sig',
            expiresAt: 1,
            capabilities: { llm: false, wispr: false },
            app: { name: 'Demo', vocabulary: [] },
          });
        }
        if (url.endsWith('/events')) {
          eventCalls += 1;
          return json({
            events: [{ ts: 1, sessionId: 's', type: 'policy', action: 'list_items', reason: 'OUT_OF_SCOPE' }],
          });
        }
        return json({ type: 'reply', turnId: 't1', text: 'Done', lang: 'en' });
      },
    });
    const host = document.createElement('div');
    document.body.append(host);
    voice.mount(host);
    await voice.submitTranscript('hello');
    expect(eventCalls).toBe(0);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'V', ctrlKey: true, shiftKey: true }));
    await flush();
    const panel = document.querySelector('vl-devpanel') as VlDevPanel;
    expect(panel.renderedText()).toContain('OUT_OF_SCOPE');
    expect(eventCalls).toBeGreaterThan(0);
  });
});

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function silent() {
  return {
    available: false,
    start() {
      return undefined;
    },
    stop() {
      return undefined;
    },
    onResult() {
      return undefined;
    },
    onEnd() {
      return undefined;
    },
    onError() {
      return undefined;
    },
  };
}

function silentSpeaker() {
  return {
    speak() {
      return undefined;
    },
    speakReadback() {
      return undefined;
    },
    cancel() {
      return undefined;
    },
  };
}
