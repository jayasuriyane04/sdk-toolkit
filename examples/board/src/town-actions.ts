import { defineActions, z } from '@voicelayer/core';

/** Read-only questions for the municipality page. Amounts stay on the server. */
export const townActions = defineActions({
  show_dues: {
    description: 'Read the property tax and water charge due for the signed-in household',
    risk: 'read',
    scopes: ['*'],
    executor: 'server',
    input: z.object({}),
  },
  show_office: {
    description: 'Read the municipality office address, hours, and phone',
    risk: 'read',
    scopes: ['*'],
    executor: 'server',
    input: z.object({}),
  },
});
