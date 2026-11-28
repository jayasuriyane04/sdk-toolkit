import { defineActions, z, type ActionManifest } from '@voicelayer/core';

/** Built-in form tools. They are write actions with confirmation none. There is no submit tool. */
export const builtinActions = defineActions({
  form_fill: {
    description: 'Fill named fields on a form. Do not submit the form.',
    risk: 'write',
    scopes: ['*'],
    executor: 'client',
    confirm: { require: 'none' },
    allowFreeform: { reason: 'built-in form fill accepts field text' },
    input: z.object({
      form: z.string().min(1),
      values: z.array(
        z.object({
          field: z.string().min(1),
          value: z.string(),
        }),
      ),
    }),
  },
  form_review: {
    description: 'Read a form back. Tell the user to tap the form submit control.',
    risk: 'write',
    scopes: ['*'],
    executor: 'client',
    confirm: { require: 'none' },
    input: z.object({
      form: z.string().min(1),
    }),
  },
});

/** Merges host actions with the built-in form tools. Reserved names cannot be replaced. */
export function mergeActions(actions: ActionManifest): ActionManifest {
  for (const name of Object.keys(builtinActions)) {
    if (Object.prototype.hasOwnProperty.call(actions, name)) {
      throw new Error(`Action ${name} is reserved by the SDK`);
    }
  }
  return { ...actions, ...builtinActions };
}
