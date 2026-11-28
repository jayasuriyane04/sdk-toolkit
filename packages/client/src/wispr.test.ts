import { chromeStrings, defineActions, z } from '@voicelayer/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createVoiceClient, type VoiceClient } from './client.js';
import { VlMic } from './elements.js';
import { WISPR_CLIENT_API, transcribeWispr, wisprContext } from './wispr.js';

const actions = defineActions({
  list_items: {
    description: 'List items',
    risk: 'read',
    scopes: ['*'],
    executor: 'client',
    input: z.object({}),
  },
});

describe('transcribeWispr', () => {
  it('retries a Hindi request once without a language list', async () => {
    const bodies: unknown[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')));
      if (bodies.length === 1) return new Response('no', { status: 500 });
      return new Response(JSON.stringify({ text: 'naam', detected_language: 'hi' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const transcript = await transcribeWispr({
      audioBase64: 'UklGRg==',
      language: 'hi',
      languages: ['hi', 'en'],
      accessToken: 'client-jwt',
      context: wisprContext({ appName: 'Demo', sessionId: 'ses_1', dictionary: ['alpha'] }),
      fetchImpl,
    });
    expect(transcript).toEqual({ text: 'naam', detectedLanguage: 'hi' });
    expect(bodies[0]).toMatchObject({ language: ['hi', 'en'] });
    expect(bodies[1]).not.toHaveProperty('language');
  });

  it('does not send audio past the size cap', async () => {
    let called = 0;
    const transcript = await transcribeWispr({
      audioBase64: 'A'.repeat(20_000_000),
      language: 'en',
      languages: ['en'],
      accessToken: 'client-jwt',
      context: wisprContext({ appName: 'Demo', sessionId: 'ses_1', dictionary: [] }),
      fetchImpl: () => {
        called += 1;
        throw new Error('should not send');
      },
    });
    expect(transcript).toBeNull();
    expect(called).toBe(0);
  });
});

describe('voice client Wispr fallback', () => {
  let voice: VoiceClient | undefined;

  afterEach(() => {
    voice?.destroy();
    document.body.replaceChildren();
  });

  it('shows the browser-speech notice when token minting fails', async () => {
    voice = createVoiceClient({
      endpoint: 'http://localhost/api/voice',
      actions,
      speech: silentSpeech(),
      speaker: silentSpeaker(),
      fetch: async (input) => {
        const url = String(input);
        if (url.endsWith('/session')) {
          return json({
            sessionToken: tokenFor('ses_test'),
            expiresAt: 1,
            capabilities: { llm: false, wispr: true },
            app: { name: 'Demo', vocabulary: ['alpha'] },
          });
        }
        return json({ error: 'KEY_NOT_SET' }, 404);
      },
    });
    const host = document.createElement('div');
    document.body.append(host);
    voice.mount(host);
    const mic = host.querySelector('vl-mic') as VlMic;
    mic.pointerDown();
    await flush();
    expect(mic.replyText).toBe(chromeStrings('en').wisprFallback);
  });

  it('sends app context to Wispr and does not send the user id', async () => {
    const wisprBodies: Array<{ url: string; authorization: string | null; body: Record<string, unknown> }> = [];
    const turns: unknown[] = [];
    voice = createVoiceClient({
      endpoint: 'http://localhost/api/voice',
      actions,
      language: 'hi',
      languages: ['hi', 'en'],
      speech: silentSpeech(),
      speaker: silentSpeaker(),
      capture: () => Promise.resolve({ stop: () => Promise.resolve('UklGRg==') }),
      wisprSocket: class {
        onopen: ((event: Event) => void) | null = null;
        onmessage: ((event: MessageEvent) => void) | null = null;
        onerror: ((event: Event) => void) | null = null;
        onclose: ((event: Event) => void) | null = null;
        constructor(url: string) {
          void url;
          queueMicrotask(() => this.onerror?.(new Event('error')));
        }
        send(data: string): void {
          void data;
        }
        close(): void {
          return undefined;
        }
      },
      wisprFetch: async (input, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        wisprBodies.push({
          url: String(input),
          authorization: new Headers(init?.headers).get('authorization'),
          body,
        });
        if (wisprBodies.length === 1) return new Response('no', { status: 422 });
        return json({ text: 'ek do teen char', detected_language: 'hi' });
      },
      fetch: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/session')) {
          return json({
            sessionToken: tokenFor('ses_live'),
            expiresAt: 1,
            capabilities: { llm: false, wispr: true },
            app: { name: 'Demo', vocabulary: ['alpha'] },
          });
        }
        if (url.endsWith('/stt-token')) return json({ accessToken: 'client-jwt', expiresIn: 900 });
        turns.push(JSON.parse(String(init?.body ?? '{}')));
        return json({ type: 'reply', turnId: 't1', text: 'Done', lang: 'hi' });
      },
    });
    const host = document.createElement('div');
    document.body.append(host);
    voice.mount(host);
    const mic = host.querySelector('vl-mic') as VlMic;
    let now = 0;
    mic.now = () => now;
    mic.pointerDown();
    await flush();
    now = 300;
    mic.pointerUp();
    await flush();
    expect(wisprBodies[0]?.url).toBe(WISPR_CLIENT_API);
    expect(wisprBodies[0]?.authorization).toBe('Bearer client-jwt');
    expect(wisprBodies[0]?.body['language']).toEqual(['hi', 'en']);
    expect(wisprBodies[1]?.body).not.toHaveProperty('language');
    expect(JSON.stringify(wisprBodies)).not.toContain('hidden-user');
    const context = wisprBodies[1]?.body['context'] as {
      app: { name: string; type: string };
      dictionary_context: string[];
      conversation: { id: string };
    };
    expect(context.app).toEqual({ name: 'Demo', type: 'other' });
    expect(context.dictionary_context).toEqual(expect.arrayContaining(['alpha', 'list_items', 'List items']));
    expect(context.conversation.id).toBe('ses_live');
    expect(turns[0]).toMatchObject({ transcript: 'ek do teen char', detectedLanguage: 'hi' });
  });
});

function tokenFor(sessionId: string): string {
  const json = JSON.stringify({ sessionId, userId: 'hidden-user', origin: 'http://localhost', exp: 1 });
  return `${btoa(json)}.sig`;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function silentSpeech() {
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
