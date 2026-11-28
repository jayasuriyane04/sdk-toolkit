import Anthropic, { RateLimitError } from '@anthropic-ai/sdk';
import type { ContentBlockParam, Message, MessageCreateParams, MessageParam, Tool } from '@anthropic-ai/sdk/resources/messages/messages.js';
import type { LLMAdapter, LLMContentBlock, LLMMessage, LLMRequest, LLMResponse, LLMStopReason } from './llm.js';

/** Default model. Official Claude Opus 5.5 id on the Claude API. */
export const DEFAULT_MODEL = 'claude-opus-5-5';

/** Thrown after a rate limit persists through one retry. The loop turns this into a friendly error. */
export class ModelRateLimitError extends Error {
  constructor() {
    super('The model rate limit persisted after one retry');
    this.name = 'ModelRateLimitError';
  }
}

/** Options for the Anthropic adapter. `fetch` is for tests and must not be pointed at a live secret. */
export interface AnthropicAdapterOptions {
  apiKey?: string;
  model?: string;
  /** Included only when set to `fast`. The default request omits `speed`. */
  speed?: 'fast';
  maxTokens?: number;
  fetch?: typeof fetch;
}

/**
 * Claude adapter. It suggests tool calls and never executes them.
 * History passed in is sent through, including thinking blocks and their signatures.
 */
export class AnthropicAdapter implements LLMAdapter {
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly speed: 'fast' | undefined;
  private readonly maxTokens: number;

  constructor(options: AnthropicAdapterOptions = {}) {
    const apiKey = options.apiKey ?? process.env['ANTHROPIC_API_KEY'] ?? '';
    this.model = options.model ?? process.env['VOICELAYER_MODEL'] ?? DEFAULT_MODEL;
    this.speed = options.speed;
    this.maxTokens = options.maxTokens ?? 2048;
    this.client = new Anthropic({
      apiKey,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }

  async complete(request: LLMRequest): Promise<LLMResponse> {
    try {
      return await this.send(request);
    } catch (error) {
      if (!(error instanceof RateLimitError)) throw error;
      try {
        return await this.send(request);
      } catch (retryError) {
        if (retryError instanceof RateLimitError) throw new ModelRateLimitError();
        throw retryError;
      }
    }
  }

  private async send(request: LLMRequest): Promise<LLMResponse> {
    const params: MessageCreateParams = {
      model: this.model,
      max_tokens: this.maxTokens,
      system: [
        {
          type: 'text',
          text: request.system,
          cache_control: { type: 'ephemeral' },
        },
      ],
      tools: request.tools.map((tool, index) => {
        const definition: Tool = {
          name: tool.name,
          description: tool.description,
          input_schema: tool.inputSchema as Tool.InputSchema,
          strict: true,
        };
        if (index === request.tools.length - 1) definition.cache_control = { type: 'ephemeral' };
        return definition;
      }),
      tool_choice: { type: 'auto' },
      output_config: { effort: 'low' },
      messages: request.messages.map(toMessageParam),
      ...(this.speed === 'fast' ? { speed: 'fast' as const } : {}),
    };
    const message = await this.client.messages.create(params);
    return fromMessage(message);
  }
}

function toMessageParam(message: LLMMessage): MessageParam {
  if (typeof message.content === 'string') return { role: message.role, content: message.content };
  if (message.role === 'system') {
    return {
      role: 'system',
      content: message.content
        .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
        .map((block) => block.text)
        .join('\n'),
    };
  }
  return { role: message.role, content: message.content.map((block) => toBlock(block)) };
}

function toBlock(block: LLMContentBlock): ContentBlockParam {
  if (block.type === 'text') return { type: 'text', text: block.text };
  if (block.type === 'thinking') {
    return { type: 'thinking', thinking: block.thinking, signature: block.signature ?? '' };
  }
  if (block.type === 'tool_use') {
    return { type: 'tool_use', id: block.id, name: block.name, input: asRecord(block.input) };
  }
  return {
    type: 'tool_result',
    tool_use_id: block.tool_use_id,
    content: block.content,
    ...(block.is_error ? { is_error: true } : {}),
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function fromMessage(message: Message): LLMResponse {
  const content: LLMContentBlock[] = [];
  for (const block of message.content) {
    if (block.type === 'text') content.push({ type: 'text', text: block.text });
    else if (block.type === 'thinking') content.push({ type: 'thinking', thinking: block.thinking, signature: block.signature });
    else if (block.type === 'tool_use') content.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input });
  }
  const stopReason = normalizeStop(message.stop_reason);
  const response: LLMResponse = { stopReason, content };
  if (message.stop_reason === 'refusal' && message.stop_details && 'category' in message.stop_details) {
    response.stopDetails = String(message.stop_details.category);
  }
  return response;
}

function normalizeStop(stop: Message['stop_reason']): LLMStopReason {
  if (stop === 'tool_use' || stop === 'end_turn' || stop === 'max_tokens' || stop === 'refusal') return stop;
  return 'end_turn';
}
