import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { createVoiceServer } from '@voicelayer/server';
import { actions, items } from './actions.js';

const here = dirname(fileURLToPath(import.meta.url));

const voice = createVoiceServer({
  actions,
  app: {
    name: 'Demo',
    description: 'A small voice demo with a form and a few items',
    vocabulary: ['item', 'pincode'],
  },
  authenticate: () => ({ userId: 'demo-user' }),
  allowedOrigins: ['http://localhost:3000'],
  serverHandlers: {
    list_items: (_args, ctx) => ({
      model: items.map((item) => ({ item: ctx.handle('item', item.id, item.name), name: item.name })),
      ui: { kind: 'item_list', names: items.map((item) => item.name) },
    }),
    get_item: ({ item }) => {
      const found = items.find((row) => row.id === item);
      return { model: found ? { name: found.name } : { missing: true } };
    },
    submit_request: {
      confirm: ({ item }) => ({
        title: 'Submit request',
        rows: [['Item', items.find((row) => row.id === item)?.name ?? 'Item']],
      }),
      run: () => ({ model: { status: 'submitted' }, ui: { kind: 'done' } }),
    },
  },
});

const app = new Hono();

app.all('/api/voice/*', (c) => voice.handler(c.req.raw));

app.get('/', (c) => {
  c.header('content-type', 'text/html; charset=utf-8');
  return c.body(readFileSync(join(here, '../public/index.html'), 'utf8'));
});

app.get('/app.js', (c) => {
  c.header('content-type', 'text/javascript; charset=utf-8');
  return c.body(readFileSync(join(here, 'app.js'), 'utf8'));
});

const port = 3000;
serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, () => {
  console.info(`Playground listening on http://localhost:${port}`);
});
