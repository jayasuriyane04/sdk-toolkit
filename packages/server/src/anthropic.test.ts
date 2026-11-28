import { defineActions, z } from '@voicelayer/core';
import { describe, expect, it } from 'vitest';
import { AnthropicAdapter, DEFAULT_MODEL } from './anthropic.js';
import { toolsFromManifest, type LLMMessage } from './llm.js';

const actions = defineActions({
  list_items: {
    description: 'List items',
    risk: 'read',
    scopes: ['*'],
    executor: 'client',
    input: z.object({ note: z.string().regex(/^x/).optional() }),
  },
});

function messageBody(content: unknown[], stopReason = 'tool_use'): unknown {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: DEFAULT_MODEL,
    stop_reason: stopReason,
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 3, output_tokens: 2 },
    content,
  };
}

describe('AnthropicAdapter', () => {
  it('sends strict tools and keeps a thinking block in the next request', async () => {
    const bodies: unknown[] = [];
    const thinking = { type: 'thinking', thinking: 'look at the tool', signature: 'sig_test' };
    const fetchImpl: typeof fetch = async (_input, init) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')));
      const first = bodies.length === 1;
      return new Response(
        JSON.stringify(
          messageBody(
            first
              ? [thinking, { type: 'tool_use', id: 'toolu_1', name: 'list_items', input: {} }]
              : [{ type: 'text', text: 'done' }],
          ),
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };
    const adapter = new AnthropicAdapter({ apiKey: 'test-key', fetch: fetchImpl });
    const tools = toolsFromManifest(actions);
    const first = await adapter.complete({
      system: 'You are a voice assistant.',
      tools,
      messages: [{ role: 'user', content: 'hello' }],
    });
    const request = bodies[0] as {
      model: string;
      thinking?: unknown;
      output_config?: { effort?: string };
      speed?: string;
      tool_choice?: { type?: string };
      tools?: Array<{ strict?: boolean; input_schema?: { additionalProperties?: boolean; pattern?: unknown } }>;
    };
    expect(request.model).toBe(DEFAULT_MODEL);
    expect(request.thinking).toBeUndefined();
    expect(request.output_config?.effort).toBe('low');
    expect(request.speed).toBeUndefined();
    expect(request.tool_choice).toEqual({ type: 'auto' });
    expect(request.tools?.[0]?.strict).toBe(true);
    expect(request.tools?.[0]?.input_schema?.additionalProperties).toBe(false);
    expect(JSON.stringify(request.tools?.[0]?.input_schema)).not.toContain('pattern');
    expect(first.content).toContainEqual(thinking);

    const history: LLMMessage[] = [
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: first.content },
    ];
    await adapter.complete({ system: 'You are a voice assistant.', tools, messages: history });
    const second = bodies[1] as { messages?: Array<{ content?: unknown }> };
    expect(JSON.stringify(second.messages)).toContain('sig_test');
    expect(JSON.stringify(second.messages)).toContain('look at the tool');
  });

  it('retries a rate limit once', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(messageBody([{ type: 'text', text: 'ok' }], 'end_turn')), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const adapter = new AnthropicAdapter({ apiKey: 'test-key', fetch: fetchImpl });
    const response = await adapter.complete({
      system: 'You are a voice assistant.',
      tools: [],
      messages: [{ role: 'user', content: 'hello' }],
    });
    expect(calls).toBe(2);
    expect(response.stopReason).toBe('end_turn');
    expect(response.content).toContainEqual({ type: 'text', text: 'ok' });
  });
});
