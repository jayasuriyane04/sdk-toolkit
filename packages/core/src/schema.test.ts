import { describe, expect, it } from 'vitest';
import { handle, toolInputJsonSchema, z } from './index.js';

describe('toolInputJsonSchema', () => {
  const input = z.object({
    item: handle('item'),
    note: z.string().optional(),
    choice: z.enum(['a', 'b']).optional(),
    nested: z.object({ flag: z.boolean() }).optional(),
  });

  const schema = toolInputJsonSchema(input);

  it('closes objects and requires every key', () => {
    expect(schema['additionalProperties']).toBe(false);
    expect(schema['required']).toEqual(['item', 'note', 'choice', 'nested']);
    const properties = schema['properties'] as Record<string, Record<string, unknown>>;
    expect(properties['nested']?.['additionalProperties']).toBe(false);
  });

  it('makes optional keys nullable and strips pattern from the model schema', () => {
    const properties = schema['properties'] as Record<string, { type?: unknown; pattern?: unknown; enum?: unknown }>;
    expect(properties['note']?.['type']).toEqual(['string', 'null']);
    expect(properties['note']?.['pattern']).toBeUndefined();
    expect(properties['item']?.['pattern']).toBeUndefined();
    expect(properties['choice']?.['enum']).toEqual(['a', 'b', null]);
    expect(JSON.stringify(schema)).not.toContain('pattern');
    expect(JSON.stringify(schema)).not.toContain('x-vl-handle');
  });

  it('still enforces pattern in Zod', () => {
    const parsed = input.safeParse({ item: 'not-a-handle', note: null, choice: null, nested: null });
    expect(parsed.success).toBe(false);
    const ok = input.safeParse({
      item: 'h_item_abc1234567',
      note: 'kept',
      choice: 'a',
      nested: { flag: true },
    });
    expect(ok.success).toBe(true);
  });
});
