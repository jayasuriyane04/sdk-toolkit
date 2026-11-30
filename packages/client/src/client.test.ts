import { argsHash, defineActions, handle, z } from '@voicelayer/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createVoiceClient, type VoiceClient } from './client.js';

const actions = defineActions({
  submit_request: {
    description: 'Submit a request',
    risk: 'sensitive',
    scopes: ['*'],
    executor: 'client',
    input: z.object({ item: handle('item') }),
  },
});

interface Captured {
  url: string;
  body: unknown;
  authorization: string | null;
  credentials: RequestCredentials | undefined;
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

describe('createVoiceClient', () => {
  let voice: VoiceClient | undefined;

  afterEach(() => {
    voice?.destroy();
    document.body.replaceChildren();
  });

  it('classifies a pending voice confirmation locally and does not send that utterance as a turn', async () => {
    const seen: Captured[] = [];
    let now = 0;
    voice = createVoiceClient({
      endpoint: 'http://localhost/api/voice',
      actions,
      clock: () => now,
      speech: silentSpeech(),
      speaker: silentSpeaker(),
      fetch: async (input, init) => {
        seen.push(capture(input, init));
        const url = String(input);
        if (url.endsWith('/session')) return json(sessionBody());
        if (url.endsWith('/turn')) {
          return json({
            type: 'confirm',
            turnId: 't1',
            intent: {
              intentId: 'int-1',
              action: 'submit_request',
              args: { item: 'h_item_abcdefghij' },
              expiresAt: 60_000,
              require: 'voice',
              card: { title: 'Submit request', rows: [['Item', 'ending']] },
            },
          });
        }
        return json({ type: 'reply', turnId: 't1', text: 'Done', lang: 'en' });
      },
    });
    voice.setScope('desk');
    await voice.submitTranscript('submit it');
    await voice.submitTranscript('please say okay now');
    await voice.submitTranscript('yes');
    const paths = seen.map((entry) => new URL(entry.url).pathname);
    expect(paths).toEqual(['/api/voice/session', '/api/voice/turn', '/api/voice/confirm']);
    expect(seen[1]?.body).toMatchObject({ transcript: 'submit it', scope: 'desk', forms: [] });
    expect(seen[2]?.body).toEqual({ intentId: 'int-1', decision: 'approve' });
    expect(seen[0]?.authorization).toBeNull();
    expect(seen[1]?.authorization).toBe('Bearer token-1');
    expect(seen[1]?.credentials).toBe('omit');

    now = 61_000;
    await voice.submitTranscript('submit another');
    await voice.submitTranscript('yes');
    expect(seen.map((entry) => new URL(entry.url).pathname).filter((path) => path.endsWith('/confirm'))).toHaveLength(1);
  });

  it('does not run a sensitive handler without a matching grant, and omits ui from results', async () => {
    const seen: Captured[] = [];
    let runs = 0;
    const ui: unknown[] = [];
    let resultPosts = 0;
    const args = { item: 'real-1' };
    const call = {
      callId: 'call-1',
      action: 'submit_request',
      args,
      grant: { intentId: 'int-1', argsHash: argsHash(args), sig: 'sig' },
    };
    voice = createVoiceClient({
      endpoint: 'http://localhost/api/voice',
      actions,
      onUI: (payload) => ui.push(payload),
      speech: silentSpeech(),
      speaker: silentSpeaker(),
      handlers: {
        submit_request: () => {
          runs += 1;
          return { ui: { kind: 'done' }, model: { status: 'submitted' } };
        },
      },
      fetch: async (input, init) => {
        seen.push(capture(input, init));
        const url = String(input);
        if (url.endsWith('/session')) return json(sessionBody());
        if (url.endsWith('/turn')) {
          return json({ type: 'execute', turnId: 't1', calls: [{ callId: 'call-1', action: 'submit_request', args }] });
        }
        resultPosts += 1;
        if (resultPosts === 1) return json({ type: 'reply', turnId: 't1', text: 'Blocked', lang: 'en' });
        return json({ type: 'error', code: 'UNEXPECTED', message: 'extra' });
      },
    });
    await voice.submitTranscript('submit it');
    expect(runs).toBe(0);
    expect(ui).toEqual([]);
    const posted = seen.find((entry) => entry.url.endsWith('/results'))?.body as { results: Array<Record<string, unknown>> };
    expect(posted.results[0]).toEqual({ callId: 'call-1', ok: false, error: 'GRANT_INVALID' });
    expect(posted.results[0]).not.toHaveProperty('ui');

    voice.destroy();
    seen.length = 0;
    runs = 0;
    resultPosts = 0;
    voice = createVoiceClient({
      endpoint: 'http://localhost/api/voice',
      actions,
      onUI: (payload) => ui.push(payload),
      speech: silentSpeech(),
      speaker: silentSpeaker(),
      handlers: {
        submit_request: () => {
          runs += 1;
          return { ui: { kind: 'done' }, model: { status: 'submitted' } };
        },
      },
      fetch: async (input, init) => {
        seen.push(capture(input, init));
        const url = String(input);
        if (url.endsWith('/session')) return json(sessionBody());
        if (url.endsWith('/turn')) return json({ type: 'execute', turnId: 't1', calls: [call] });
        resultPosts += 1;
        if (resultPosts === 1) return json({ type: 'execute', turnId: 't1', calls: [call] });
        return json({ type: 'reply', turnId: 't1', text: 'Done', lang: 'en' });
      },
    });
    await voice.submitTranscript('submit it');
    expect(runs).toBe(1);
    expect(ui).toEqual([{ kind: 'done' }]);
    const bodies = seen.filter((entry) => entry.url.endsWith('/results')).map((entry) => entry.body) as Array<{
      results: Array<Record<string, unknown>>;
    }>;
    expect(bodies[0]?.results[0]).toEqual({ callId: 'call-1', ok: true, model: { status: 'submitted' } });
    expect(bodies[1]?.results[0]).toEqual({ callId: 'call-1', ok: true, model: { status: 'submitted' } });
    expect(JSON.stringify(bodies)).not.toContain('"ui"');
  });

  it('keeps a tap confirmation off the turn route and posts nothing after expiry', async () => {
    const seen: Captured[] = [];
    let now = 0;
    voice = createVoiceClient({
      endpoint: 'http://localhost/api/voice',
      actions,
      clock: () => now,
      speech: silentSpeech(),
      speaker: silentSpeaker(),
      fetch: async (input, init) => {
        seen.push(capture(input, init));
        const url = String(input);
        if (url.endsWith('/session')) return json(sessionBody());
        if (url.endsWith('/turn')) {
          return json({
            type: 'confirm',
            turnId: 't1',
            intent: {
              intentId: 'int-2',
              action: 'submit_request',
              args: { item: 'h_item_abcdefghij' },
              expiresAt: 1_000,
              require: 'tap',
              card: { title: 'Submit request', rows: [] },
            },
          });
        }
        return json({ type: 'reply', turnId: 't1', text: 'Done', lang: 'en' });
      },
    });
    await voice.submitTranscript('submit it');
    await voice.submitTranscript('yes');
    expect(seen.filter((entry) => entry.url.endsWith('/turn'))).toHaveLength(1);
    expect(seen.filter((entry) => entry.url.endsWith('/confirm'))).toHaveLength(0);
    now = 1_000;
    await voice.approve();
    expect(seen.filter((entry) => entry.url.endsWith('/confirm'))).toHaveLength(0);
  });

  it('sends microphone audio to the server for transcription before the turn', async () => {
    const seen: Captured[] = [];
    const audio = 'A'.repeat(160);
    voice = createVoiceClient({
      endpoint: 'http://localhost/api/voice',
      actions,
      speech: silentSpeech(),
      speaker: silentSpeaker(),
      capture: () => Promise.resolve({ stop: () => Promise.resolve(audio) }),
      fetch: async (input, init) => {
        seen.push(capture(input, init));
        const url = String(input);
        if (url.endsWith('/session')) {
          return json({
            sessionToken: 'token-1',
            expiresAt: 1,
            capabilities: { llm: true, wispr: false },
            app: { name: 'Demo', vocabulary: [] },
          });
        }
        if (url.endsWith('/transcribe')) return json({ text: 'hello there', detectedLanguage: 'en' });
        return json({ type: 'reply', turnId: 't1', text: 'Hi', lang: 'en' });
      },
    });
    const host = document.createElement('div');
    document.body.append(host);
    voice.mount(host);
    const mic = host.querySelector('vl-mic') as HTMLElement & { now: () => number; pointerDown(): void; pointerUp(): void };
    let now = 0;
    mic.now = () => now;
    mic.pointerDown();
    await new Promise((resolve) => setTimeout(resolve, 0));
    now = 400;
    mic.pointerUp();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const paths = seen.map((entry) => new URL(entry.url).pathname);
    expect(paths).toEqual(['/api/voice/session', '/api/voice/transcribe', '/api/voice/turn']);
    expect(seen[1]?.body).toEqual({ audioBase64: audio });
    expect(seen[2]?.body).toMatchObject({ transcript: 'hello there', detectedLanguage: 'en' });
  });

  it('ends a take when VAD fires and then sends the turn', async () => {
    const seen: Captured[] = [];
    let silence: (() => void) | undefined;
    voice = createVoiceClient({
      endpoint: 'http://localhost/api/voice',
      actions,
      speech: silentSpeech(),
      speaker: silentSpeaker(),
      capture: () =>
        Promise.resolve({
          stop: () => Promise.resolve('A'.repeat(160)),
          watchSilence: (done) => {
            silence = done;
          },
        }),
      fetch: async (input, init) => {
        seen.push(capture(input, init));
        const url = String(input);
        if (url.endsWith('/session')) {
          return json({
            sessionToken: 'token-1',
            expiresAt: 1,
            capabilities: { llm: true, wispr: false },
            app: { name: 'Demo', vocabulary: [] },
          });
        }
        if (url.endsWith('/transcribe')) return json({ text: 'what is due', detectedLanguage: 'en' });
        return json({ type: 'reply', turnId: 't1', text: 'Two thousand rupees', lang: 'en' });
      },
    });
    const host = document.createElement('div');
    document.body.append(host);
    voice.mount(host);
    await voice.beginTalk();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(typeof silence).toBe('function');
    silence?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const paths = seen.map((entry) => new URL(entry.url).pathname);
    expect(paths).toEqual(['/api/voice/session', '/api/voice/transcribe', '/api/voice/turn']);
    expect(seen[2]?.body).toMatchObject({ transcript: 'what is due', detectedLanguage: 'en' });
  });
});

function sessionBody(): unknown {
  return {
    sessionToken: 'token-1',
    expiresAt: 1,
    capabilities: { llm: false, wispr: false },
    app: { name: 'Demo', vocabulary: [] },
  };
}

function capture(input: RequestInfo | URL, init?: RequestInit): Captured {
  const headers = new Headers(init?.headers);
  return {
    url: String(input),
    body: init?.body ? JSON.parse(String(init.body)) : null,
    authorization: headers.get('authorization'),
    credentials: init?.credentials,
  };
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
