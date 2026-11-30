import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { createVoiceServer } from '@voicelayer/server';
import { actions } from './actions.js';
import {
  boardName,
  boardView,
  consumer,
  dueStatement,
  fileTicket,
  inr,
  listStatements,
  settle,
  statementById,
  usageMonths,
} from './ledger.js';
import { townActions } from './town-actions.js';
import { dues, office, resident, townName, townView } from './town-data.js';

const here = dirname(fileURLToPath(import.meta.url));

function loadEnv(file: string): void {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    const existing = process.env[key];
    if (existing !== undefined && existing.length > 0) continue;
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

loadEnv(join(here, '../../../.env'));
loadEnv(join(process.cwd(), '.env'));

const port = Number(process.env.PORT ?? 3000);
const origins = [
  `http://localhost:${port}`,
  ...(process.env.PUBLIC_ORIGIN ? [process.env.PUBLIC_ORIGIN] : []),
];

const voice = createVoiceServer({
  actions,
  app: {
    name: boardName,
    description: 'A demonstration consumer portal for one domestic connection. Amounts come from the ledger.',
    vocabulary: ['bill', 'electricity', 'units', 'due', 'payment', 'supply', 'meter', 'tariff'],
  },
  authenticate: () => ({ userId: 'demo-consumer' }),
  allowedOrigins: origins,
  serverHandlers: {
    show_account: (_args, ctx) => {
      const due = dueStatement();
      return {
        model: {
          name: consumer.name,
          connection: `ending ${consumer.number.replace(/\D/g, '').slice(-4)}`,
          tariff: consumer.tariff,
          loadKw: consumer.loadKw,
          status: consumer.status,
          ...(due
            ? {
                statement: ctx.handle('statement', due.id, due.period),
                period: due.period,
                units: due.units,
                amount: due.amount,
                due: due.due,
              }
            : { nothingDue: true }),
        },
        ui: { kind: 'refresh' },
      };
    },
    list_statements: (_args, ctx) => ({
      model: listStatements().map((row) => ({
        statement: ctx.handle('statement', row.id, row.period),
        period: row.period,
        units: row.units,
        amount: row.amount,
        due: row.due,
        status: row.status,
      })),
      ui: { kind: 'refresh' },
    }),
    show_usage: () => ({
      model: usageMonths().map((month) => ({ period: month.period, units: month.units })) as Array<Record<string, unknown>>,
      ui: { kind: 'refresh' },
    }),
    pay_statement: {
      confirm: ({ statement }) => {
        const row = statementById(statement);
        return {
          title: 'Pay this bill',
          rows: [
            ['Period', row?.period ?? 'Bill'],
            ['Amount', row ? inr(row.amount) : ''],
            ['Connection', consumer.number],
          ],
        };
      },
      run: ({ statement }) => {
        const row = settle(statement);
        if (!row) return { model: { missing: true }, ui: { kind: 'refresh' } };
        return {
          model: { status: 'paid', period: row.period, amount: row.amount },
          ui: { kind: 'refresh' },
        };
      },
    },
    report_supply: {
      confirm: ({ issue }) => ({
        title: 'Report supply problem',
        rows: [
          ['Problem', issue.replaceAll('_', ' ')],
          ['Connection', consumer.number],
        ],
      }),
      run: ({ issue }) => {
        const ticket = fileTicket(issue);
        return {
          model: { status: ticket.status, problem: ticket.label },
          ui: { kind: 'refresh' },
        };
      },
    },
  },
});

const town = createVoiceServer({
  actions: townActions,
  app: {
    name: townName,
    description: 'A demonstration municipal page. Dues come from the office ledger.',
    vocabulary: ['property', 'tax', 'water', 'due', 'office', 'ward', 'municipality'],
  },
  authenticate: () => ({ userId: 'demo-resident' }),
  allowedOrigins: origins,
  serverHandlers: {
    show_dues: () => ({
      model: {
        name: resident.name,
        assessment: resident.assessment,
        address: resident.address,
        propertyTax: dues.property.amount,
        propertyDue: dues.property.due,
        waterCharge: dues.water.amount,
        waterDue: dues.water.due,
      },
    }),
    show_office: () => ({
      model: office,
    }),
  },
});

const app = new Hono();

app.all('/api/voice/*', (c) => voice.handler(c.req.raw));
app.all('/api/town/*', (c) => {
  if (c.req.path.endsWith('/info')) return c.json(townView());
  return town.handler(c.req.raw);
});

app.get('/api/board', (c) => c.json(boardView()));

app.get('/', (c) => {
  c.header('content-type', 'text/html; charset=utf-8');
  return c.body(readFileSync(join(here, '../public/index.html'), 'utf8'));
});

app.get('/municipality', (c) => {
  c.header('content-type', 'text/html; charset=utf-8');
  return c.body(readFileSync(join(here, '../public/town.html'), 'utf8'));
});

app.get('/app.js', (c) => {
  c.header('content-type', 'text/javascript; charset=utf-8');
  return c.body(readFileSync(join(here, 'app.js'), 'utf8'));
});

app.get('/town.js', (c) => {
  c.header('content-type', 'text/javascript; charset=utf-8');
  return c.body(readFileSync(join(here, 'town.js'), 'utf8'));
});

serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, () => {
  console.info(`Puducherry Power Desk portal on http://localhost:${port}`);
});
