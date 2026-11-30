import { defineActions, z } from '@voicelayer/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { createVoiceServer, MockLLM, type LLMResponse, type VoiceServer } from './index.js';

const ORIGIN = 'http://localhost:3000';

beforeAll(() => {
  process.env['VOICELAYER_SECRET'] = 'test-secret-test-secret-test-secret';
  delete process.env['ANTHROPIC_API_KEY'];
  delete process.env['SARVAM_API_KEY'];
  delete process.env['WISPR_API_KEY'];
});

const actions = defineActions({
  save_code: {
    description: 'Save a code',
    risk: 'write',
    scopes: ['*'],
    executor: 'server',
    confirm: { require: 'none' },
    input: z.object({ code: z.string() }),
  },
});

describe('spoken number handles', () => {
  it('keeps a spoken 6-digit run out of model history and resolves it for the handler', async () => {
    let received = '';
    const llm = new MockLLM([
      (request) => {
        const handle = JSON.stringify(request.messages).match(/h_spoken_number_[a-z0-9]{10}/)?.[0] ?? '';
        return tool('call-1', 'save_code', { code: handle });
      },
      text('Saved'),
    ]);
    const server = boot(llm, (code) => {
      received = code;
    });
    const session = await openSession(server);
    const step = await post(server, session.token, {
      transcript: 'nine eight double four one two',
      detectedLanguage: 'en',
      scope: 'desk',
    });
    expect(step).toMatchObject({ type: 'reply', text: 'Saved' });
    expect(received).toBe('984412');
    const history = JSON.stringify(llm.calls.map((call) => call.messages));
    expect(history).not.toContain('984412');
    expect(history).toContain('h_spoken_number_');
    expect(history).toContain('‹N1›');
  });

  it('normalizes an amount-only utterance before the handle pass', async () => {
    let received = '';
    const llm = new MockLLM([
      (request) => {
        const handle = JSON.stringify(request.messages).match(/h_spoken_number_[a-z0-9]{10}/)?.[0] ?? '';
        return tool('call-1', 'save_code', { code: handle });
      },
      text('Saved'),
    ]);
    const server = boot(llm, (code) => {
      received = code;
    });
    const session = await openSession(server);
    await post(server, session.token, { transcript: 'two lakh', detectedLanguage: 'en', scope: 'desk' });
    expect(received).toBe('200000');
    expect(JSON.stringify(llm.calls.map((call) => call.messages))).not.toContain('200000');
  });
});

function boot(llm: MockLLM, onCode: (code: string) => void): VoiceServer {
  return createVoiceServer({
    actions,
    app: { name: 'Demo', description: 'A demo', vocabulary: [] },
    allowedOrigins: [ORIGIN],
    authenticate: () => ({ userId: 'demo-user' }),
    llm,
    serverHandlers: {
      save_code: ({ code }) => {
        onCode(String(code));
        return { model: { ok: true } };
      },
    },
  });
}

function tool(id: string, name: string, input: unknown): LLMResponse {
  return { stopReason: 'tool_use', content: [{ type: 'tool_use', id, name, input }] };
}

function text(value: string): LLMResponse {
  return { stopReason: 'end_turn', content: [{ type: 'text', text: value }] };
}

async function openSession(server: VoiceServer): Promise<{ token: string }> {
  const response = await server.handler(
    new Request('http://localhost:3000/api/voice/session', { method: 'POST', headers: { origin: ORIGIN } }),
  );
  const body = (await response.json()) as { sessionToken: string };
  return { token: body.sessionToken };
}

async function post(server: VoiceServer, token: string, body: unknown): Promise<unknown> {
  const response = await server.handler(
    new Request('http://localhost:3000/api/voice/turn', {
      method: 'POST',
      headers: { origin: ORIGIN, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
  return response.json();
}
