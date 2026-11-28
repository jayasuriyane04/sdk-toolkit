import { argsHash, defineActions, handle, z } from '@voicelayer/core';
import { describe, expect, it } from 'vitest';
import { createClientContext, executeVoiceCall } from './executor.js';

const actions = defineActions({
  list_items: {
    description: 'List items',
    risk: 'read',
    scopes: ['*'],
    executor: 'client',
    input: z.object({}),
  },
  save_note: {
    description: 'Save a note',
    risk: 'write',
    scopes: ['*'],
    executor: 'client',
    confirm: { require: 'none' },
    input: z.object({ text: z.string() }),
  },
  edit_note: {
    description: 'Edit a note',
    risk: 'write',
    scopes: ['*'],
    executor: 'client',
    input: z.object({ text: z.string() }),
  },
  submit_request: {
    description: 'Submit a request',
    risk: 'sensitive',
    scopes: ['*'],
    executor: 'client',
    input: z.object({ item: handle('item') }),
  },
});

describe('executeVoiceCall', () => {
  it('runs a read and a confirmation-none write without a grant', async () => {
    let runs = 0;
    const handler = () => {
      runs += 1;
      return { model: { ok: true } };
    };
    const read = await executeVoiceCall({ callId: 'c1', action: 'list_items', args: {} }, actions.list_items, handler, createClientContext());
    const write = await executeVoiceCall(
      { callId: 'c2', action: 'save_note', args: { text: 'hello' } },
      actions.save_note,
      handler,
      createClientContext(),
    );
    expect(read.ok).toBe(true);
    expect(write.ok).toBe(true);
    expect(runs).toBe(2);
  });

  it('refuses a sensitive call until the grant hash matches, and never runs the handler early', async () => {
    let runs = 0;
    const handler = () => {
      runs += 1;
      return { ui: { kind: 'done' }, model: { status: 'submitted' } };
    };
    const args = { item: 'real-1' };
    const ctx = createClientContext();
    const missing = await executeVoiceCall(
      { callId: 'c1', action: 'submit_request', args },
      actions.submit_request,
      handler,
      ctx,
    );
    const mismatched = await executeVoiceCall(
      { callId: 'c2', action: 'submit_request', args, grant: { intentId: 'i', argsHash: argsHash({ item: 'other' }), sig: 'sig' } },
      actions.submit_request,
      handler,
      ctx,
    );
    expect(missing).toEqual({ ok: false, error: 'GRANT_INVALID' });
    expect(mismatched).toEqual({ ok: false, error: 'ARGS_MISMATCH' });
    expect(runs).toBe(0);

    const matched = await executeVoiceCall(
      { callId: 'c3', action: 'submit_request', args, grant: { intentId: 'i', argsHash: argsHash(args), sig: 'sig' } },
      actions.submit_request,
      handler,
      ctx,
    );
    expect(matched.ok).toBe(true);
    expect(matched.model).toEqual({ status: 'submitted' });
    expect(matched.ui).toEqual({ kind: 'done' });
    expect(runs).toBe(1);
  });

  it('refuses a write whose confirmation is still required when the grant is missing', async () => {
    let runs = 0;
    const outcome = await executeVoiceCall(
      { callId: 'c1', action: 'edit_note', args: { text: 'hello' } },
      actions.edit_note,
      () => {
        runs += 1;
        return {};
      },
      createClientContext(),
    );
    expect(outcome).toEqual({ ok: false, error: 'GRANT_INVALID' });
    expect(runs).toBe(0);
  });
});
