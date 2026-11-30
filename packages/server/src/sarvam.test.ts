import { defineActions, z } from '@voicelayer/core';
import { describe, expect, it } from 'vitest';
import { toolsFromManifest, type LLMMessage } from './llm.js';
import { DEFAULT_SARVAM_MODEL, ModelAuthError, SarvamAdapter } from './sarvam.js';

const actions = defineActions({
  list_items: {
    description: 'List items',
    risk: 'read',
    scopes: ['*'],
    executor: 'client',
    input: z.object({ note: z.string().regex(/^x/).optional() }),
  },
});

function completion(message: unknown, finishReason = 'tool_calls'): unknown {
  return {
    id: 'chat_test',
    object: 'chat.completion',
    created: 0,
    model: DEFAULT_SARVAM_MODEL,
    choices: [{ index: 0, finish_reason: finishReason, message }],
  };
}

describe('SarvamAdapter', () => {
  it('sends function tools and maps tool calls back into history', async () => {
    const bodies: unknown[] = [];
    const headers: Array<Record<string, string>> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')));
      headers.push(Object.fromEntries(new Headers(init?.headers).entries()));
      const first = bodies.length === 1;
      return new Response(
        JSON.stringify(
          completion(
            first
              ? { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'list_items', arguments: '{}' } }] }
              : { role: 'assistant', content: 'done' },
            first ? 'tool_calls' : 'stop',
          ),
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };
    const adapter = new SarvamAdapter({ apiKey: 'test-key', fetch: fetchImpl });
    const tools = toolsFromManifest(actions);
    const first = await adapter.complete({
      system: 'You are a voice assistant.',
      tools,
      messages: [{ role: 'user', content: 'hello' }],
    });
    expect(String(headers[0]?.['api-subscription-key'])).toBe('test-key');
    expect(headers[0]?.['authorization']).toBe('Bearer test-key');
    const request = bodies[0] as {
      model: string;
      temperature?: unknown;
      reasoning_effort?: unknown;
      tool_choice?: string;
      tools?: Array<{ type?: string; function?: { parameters?: { additionalProperties?: boolean } } }>;
    };
    expect(request.model).toBe(DEFAULT_SARVAM_MODEL);
    expect(request.temperature).toBeUndefined();
    expect(request.reasoning_effort).toBeUndefined();
    expect(request.tool_choice).toBe('auto');
    expect(request.tools?.[0]?.type).toBe('function');
    expect(request.tools?.[0]?.function?.parameters?.additionalProperties).toBe(false);
    expect(JSON.stringify(request.tools?.[0]?.function?.parameters)).not.toContain('pattern');
    expect(first.stopReason).toBe('tool_use');
    expect(first.content).toContainEqual({ type: 'tool_use', id: 'call_1', name: 'list_items', input: {} });

    const history: LLMMessage[] = [
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: first.content },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: '{"ok":true}', is_error: false }] },
    ];
    await adapter.complete({ system: 'You are a voice assistant.', tools, messages: history });
    const second = bodies[1] as { messages?: Array<{ role?: string; tool_call_id?: string; tool_calls?: unknown }> };
    const toolMessage = second.messages?.find((message) => message.role === 'tool');
    expect(toolMessage?.tool_call_id).toBe('call_1');
    expect(JSON.stringify(second.messages)).toContain('list_items');
  });

  it('retries a rate limit once', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({ error: { code: 'rate_limit_exceeded_error', message: 'slow down' } }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(completion({ role: 'assistant', content: 'ok' }, 'stop')), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const adapter = new SarvamAdapter({ apiKey: 'test-key', fetch: fetchImpl });
    const response = await adapter.complete({
      system: 'You are a voice assistant.',
      tools: [],
      messages: [{ role: 'user', content: 'hello' }],
    });
    expect(calls).toBe(2);
    expect(response.stopReason).toBe('end_turn');
    expect(response.content).toContainEqual({ type: 'text', text: 'ok' });
  });

  it('rejects an invalid key without a second attempt', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({ error: { code: 'invalid_api_key_error', message: 'bad key' } }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      });
    };
    const adapter = new SarvamAdapter({ apiKey: 'test-key', fetch: fetchImpl });
    await expect(
      adapter.complete({ system: 'You are a voice assistant.', tools: [], messages: [{ role: 'user', content: 'hello' }] }),
    ).rejects.toBeInstanceOf(ModelAuthError);
    expect(calls).toBe(1);
  });

  it('rejects a model id outside the v1 chat models', () => {
    expect(() => new SarvamAdapter({ apiKey: 'test-key', model: 'other-model' })).toThrow(/VOICELAYER_MODEL/);
  });
});
