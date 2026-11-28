import { defineActions, handle, z } from '@voicelayer/core';

/** Shared demo manifest. The server copy is the one the policy engine trusts. */
export const actions = defineActions({
  list_items: {
    description: 'List items',
    risk: 'read',
    scopes: ['*'],
    executor: 'server',
    input: z.object({}),
  },
  get_item: {
    description: 'Get one item',
    risk: 'read',
    scopes: ['*'],
    executor: 'server',
    input: z.object({ item: handle('item') }),
  },
  submit_request: {
    description: 'Submit a request for an item',
    risk: 'sensitive',
    scopes: ['*'],
    executor: 'server',
    input: z.object({ item: handle('item') }),
  },
});

export const items = [
  { id: 'real-1', name: 'First item' },
  { id: 'real-2', name: 'Second item' },
] as const;
