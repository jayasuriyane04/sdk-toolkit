import { defineActions, handle, z } from '@voicelayer/core';

/** Voice actions for the sample connection. The server ledger is the source of amounts. */
export const actions = defineActions({
  show_account: {
    description: 'Read the signed-in electricity connection and the current due bill, if one exists',
    risk: 'read',
    scopes: ['*'],
    executor: 'server',
    input: z.object({}),
  },
  list_statements: {
    description: 'List recent electricity bills for the signed-in connection',
    risk: 'read',
    scopes: ['*'],
    executor: 'server',
    input: z.object({}),
  },
  show_usage: {
    description: 'Read monthly electricity units for the signed-in connection',
    risk: 'read',
    scopes: ['*'],
    executor: 'server',
    input: z.object({}),
  },
  pay_statement: {
    description: 'Pay one electricity bill. The amount is taken from the ledger, never from speech',
    risk: 'sensitive',
    scopes: ['*'],
    executor: 'server',
    input: z.object({ statement: handle('statement') }),
  },
  report_supply: {
    description: 'Report a supply problem at the signed-in home',
    risk: 'write',
    scopes: ['*'],
    executor: 'server',
    confirm: { require: 'voice' },
    input: z.object({
      issue: z.enum(['no_supply', 'low_voltage', 'meter', 'sparking']),
    }),
  },
});
