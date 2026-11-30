import {
  ModelRateLimitError,
  type LLMAdapter,
  type LLMContentBlock,
  type LLMMessage,
  type LLMRequest,
  type LLMResponse,
  type LLMStopReason,
  type LLMTool,
} from './llm.js';

/** Dialogue model. Reasoning stays off, which suits short spoken replies. */
export const DEFAULT_SARVAM_MODEL = 'sarvam-105b-conversations';

const SARVAM_MODELS = new Set(['sarvam-105b-conversations', 'sarvam-105b']);
const ENDPOINT = 'https://api.sarvam.ai/v1/chat/completions';

/** Thrown when Sarvam rejects the subscription key. The loop turns this into a friendly error. */
export class ModelAuthError extends Error {
  constructor() {
    super('The Sarvam API key was rejected');
    this.name = 'ModelAuthError';
  }
}

/** Options for the Sarvam adapter. `fetch` is for tests and must not be pointed at a live secret. */
export interface SarvamAdapterOptions {
  apiKey?: string;
  model?: string;
  fetch?: typeof fetch;
}

interface FunctionTool {
  type: 'function';
  function: { name: string; description: string; parameters: LLMTool['inputSchema'] };
}

interface WireToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

type WireMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: WireToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

class SarvamStatusError extends Error {
  constructor(readonly status: number, readonly code: string | undefined) {
    super(`Sarvam request failed (${status})`);
    this.name = 'SarvamStatusError';
  }
}

/**
 * Sarvam chat-completions adapter. It suggests tool calls and never executes them.
 * The key is sent only on this server request.
 */
export class SarvamAdapter implements LLMAdapter {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: SarvamAdapterOptions = {}) {
    this.apiKey = options.apiKey ?? process.env['SARVAM_API_KEY']?.trim() ?? '';
    this.model = resolveModel(options.model);
    this.fetchImpl = options.fetch ?? fetch;
  }

  async complete(request: LLMRequest): Promise<LLMResponse> {
    try {
      return await this.send(request);
    } catch (error) {
      if (isAuthFailure(error)) throw new ModelAuthError();
      if (!isRateLimit(error)) throw error;
      try {
        return await this.send(request);
      } catch (retryError) {
        if (isAuthFailure(retryError)) throw new ModelAuthError();
        if (isRateLimit(retryError)) throw new ModelRateLimitError();
        throw retryError;
      }
    }
  }

  private async send(request: LLMRequest): Promise<LLMResponse> {
    const response = await this.fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'api-subscription-key': this.apiKey,
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages: toWireMessages(request.system, request.messages),
        tools: request.tools.map(toFunctionTool),
        tool_choice: 'auto',
      }),
    });
    if (response.status === 429) throw new SarvamStatusError(429, 'rate_limit_exceeded_error');
    if (!response.ok) {
      const code = await errorCode(response);
      throw new SarvamStatusError(response.status, code);
    }
    return fromCompletion(await response.json());
  }
}

/** Accepts the two v1 chat models. Any other id fails when the adapter is constructed. */
export function resolveModel(explicit?: string): string {
  const fromEnv = process.env['VOICELAYER_MODEL']?.trim();
  const chosen = (explicit ?? (fromEnv && fromEnv.length > 0 ? fromEnv : DEFAULT_SARVAM_MODEL)).trim();
  if (!SARVAM_MODELS.has(chosen)) {
    throw new Error('VOICELAYER_MODEL must be sarvam-105b-conversations or sarvam-105b');
  }
  return chosen;
}

function toFunctionTool(tool: LLMTool): FunctionTool {
  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
    },
  };
}

function toWireMessages(system: string, messages: readonly LLMMessage[]): WireMessage[] {
  const wire: WireMessage[] = [{ role: 'system', content: system }];
  for (const message of messages) {
    if (message.role === 'system') {
      wire.push({ role: 'system', content: textOf(message.content) });
      continue;
    }
    if (message.role === 'user') {
      const results = toolResults(message.content);
      if (results.length > 0) {
        for (const block of results) {
          const content = block.is_error ? `error: ${block.content}` : block.content;
          wire.push({ role: 'tool', tool_call_id: block.tool_use_id, content });
        }
        continue;
      }
      wire.push({ role: 'user', content: textOf(message.content) });
      continue;
    }
    wire.push(assistantMessage(message.content));
  }
  return wire;
}

function assistantMessage(content: LLMMessage['content']): WireMessage {
  const blocks = typeof content === 'string' ? [{ type: 'text' as const, text: content }] : content;
  const text = blocks
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text)
    .join(' ')
    .trim();
  const calls = blocks.filter((block): block is Extract<LLMContentBlock, { type: 'tool_use' }> => block.type === 'tool_use');
  const message: WireMessage = { role: 'assistant', content: text.length > 0 ? text : null };
  if (calls.length > 0) {
    message.tool_calls = calls.map((call) => ({
      id: call.id,
      type: 'function',
      function: { name: call.name, arguments: JSON.stringify(call.input ?? {}) },
    }));
  }
  return message;
}

function toolResults(content: LLMMessage['content']): Array<Extract<LLMContentBlock, { type: 'tool_result' }>> {
  if (typeof content === 'string') return [];
  return content.filter((block): block is Extract<LLMContentBlock, { type: 'tool_result' }> => block.type === 'tool_result');
}

function textOf(content: LLMMessage['content']): string {
  if (typeof content === 'string') return content;
  return content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
}

function fromCompletion(body: unknown): LLMResponse {
  const choice = firstChoice(body);
  const message = asRecord(choice['message']);
  const content: LLMContentBlock[] = [];
  if (typeof message['content'] === 'string' && message['content'].length > 0) {
    content.push({ type: 'text', text: message['content'] });
  }
  const calls = message['tool_calls'];
  if (Array.isArray(calls)) {
    for (const call of calls) {
      const item = asRecord(call);
      const fn = asRecord(item['function']);
      const name = typeof fn['name'] === 'string' ? fn['name'] : '';
      const id = typeof item['id'] === 'string' && item['id'].length > 0 ? item['id'] : `call_${content.length}`;
      content.push({ type: 'tool_use', id, name, input: parseArguments(fn['arguments']) });
    }
  }
  const finish = typeof choice['finish_reason'] === 'string' ? choice['finish_reason'] : 'stop';
  const response: LLMResponse = { stopReason: mapFinish(finish, content), content };
  if (response.stopReason === 'refusal') response.stopDetails = 'content_filter';
  return response;
}

function mapFinish(finish: string, content: readonly LLMContentBlock[]): LLMStopReason {
  if (finish === 'tool_calls' || finish === 'function_call') return 'tool_use';
  if (finish === 'length') return 'max_tokens';
  if (finish === 'content_filter') return 'refusal';
  if (content.some((block) => block.type === 'tool_use')) return 'tool_use';
  return 'end_turn';
}

function firstChoice(body: unknown): Record<string, unknown> {
  const choices = asRecord(body)['choices'];
  if (!Array.isArray(choices) || choices.length === 0) return {};
  return asRecord(choices[0]);
}

function parseArguments(value: unknown): unknown {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return {};
    }
  }
  if (value && typeof value === 'object') return value;
  return {};
}

async function errorCode(response: Response): Promise<string | undefined> {
  try {
    const body = asRecord(await response.json());
    const code = asRecord(body['error'])['code'];
    return typeof code === 'string' ? code : undefined;
  } catch {
    return undefined;
  }
}

function isRateLimit(error: unknown): boolean {
  return error instanceof SarvamStatusError && error.status === 429;
}

function isAuthFailure(error: unknown): boolean {
  return (
    error instanceof SarvamStatusError &&
    (error.status === 403 || error.code === 'invalid_api_key_error' || error.code === 'authentication_error')
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}
