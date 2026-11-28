import { describe, expect, it } from 'vitest';
import { confirmationFor, defineActions, handle, handleKindOf, z } from './index.js';

describe('defineActions', () => {
  it('accepts handles, enums, literals, and booleans on sensitive actions', () => {
    const actions = defineActions({
      submit_request: {
        description: 'Submit a request for an item',
        risk: 'sensitive',
        scopes: ['item_screen'],
        executor: 'server',
        input: z.object({
          item: handle('item'),
          mode: z.enum(['now', 'later']),
          flag: z.boolean(),
          label: z.union([z.literal('a'), z.literal('b')]),
          nested: z.object({
            child: handle('item').optional().nullable(),
          }),
        }),
      },
    });
    expect(confirmationFor(actions.submit_request.risk)).toBe('tap');
    expect(handleKindOf(actions.submit_request.input.shape.item)).toBe('item');
    type ItemInput = z.infer<(typeof actions)['submit_request']['input']>;
    const sample: ItemInput = {
      item: 'h_item_abc1234567',
      mode: 'now',
      flag: true,
      label: 'a',
      nested: { child: null },
    };
    expect(sample.item.startsWith('h_item_')).toBe(true);
  });

  it('rejects free-form strings and numbers on sensitive actions', () => {
    expect(() =>
      defineActions({
        bad_string: {
          description: 'Nope',
          risk: 'sensitive',
          scopes: ['*'],
          executor: 'server',
          input: z.object({ note: z.string() }),
        },
      }),
    ).toThrow(/free-form string/);
    expect(() =>
      defineActions({
        bad_number: {
          description: 'Nope',
          risk: 'sensitive',
          scopes: ['*'],
          executor: 'server',
          input: z.object({ count: z.number().optional() }),
        },
      }),
    ).toThrow(/free-form number/);
    expect(() =>
      defineActions({
        bad_union: {
          description: 'Nope',
          risk: 'sensitive',
          scopes: ['*'],
          executor: 'server',
          input: z.object({ value: z.union([handle('item'), z.string()]) }),
        },
      }),
    ).toThrow(/free-form string/);
    expect(() =>
      defineActions({
        bad_array: {
          description: 'Nope',
          risk: 'sensitive',
          scopes: ['*'],
          executor: 'server',
          input: z.object({ values: z.array(z.string()) }),
        },
      }),
    ).toThrow(/free-form string/);
  });

  it('rejects lowering sensitive confirmation and raising read or write confirmation', () => {
    expect(() =>
      defineActions({
        low: {
          description: 'Nope',
          risk: 'sensitive',
          scopes: ['*'],
          executor: 'server',
          confirm: { require: 'voice' },
          input: z.object({}),
        },
      }),
    ).toThrow(/sensitive/);
    expect(() =>
      defineActions({
        read_tap: {
          description: 'Nope',
          risk: 'read',
          scopes: ['*'],
          executor: 'client',
          confirm: { require: 'voice' },
          input: z.object({}),
        },
      }),
    ).toThrow(/read/);
    expect(() =>
      defineActions({
        write_tap: {
          description: 'Nope',
          risk: 'write',
          scopes: ['*'],
          executor: 'client',
          confirm: { require: 'tap' },
          input: z.object({ note: z.string() }),
        },
      }),
    ).toThrow(/write/);
  });

  it('allows a write action to lower confirmation to none and allows freeform only then', () => {
    const actions = defineActions({
      form_fill: {
        description: 'Fill a form',
        risk: 'write',
        scopes: ['*'],
        executor: 'client',
        confirm: { require: 'none' },
        allowFreeform: { reason: 'built-in form fill' },
        input: z.object({ value: z.string() }),
      },
    });
    expect(confirmationFor(actions.form_fill.risk, actions.form_fill.confirm)).toBe('none');
    expect(() =>
      defineActions({
        sneaky: {
          description: 'Nope',
          risk: 'sensitive',
          scopes: ['*'],
          executor: 'server',
          allowFreeform: { reason: 'please' },
          input: z.object({ note: z.string() }),
        },
      }),
    ).toThrow(/allowFreeform/);
  });

  it('rejects an empty handle kind', () => {
    expect(() => handle('Item')).toThrow(/handle kind/);
  });
});
