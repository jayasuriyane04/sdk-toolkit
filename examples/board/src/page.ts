import { createVoiceClient } from '@voicelayer/client';
import { actions } from './actions.js';
import { mountBillDesk } from './desk.js';

interface StatementView {
  period: string;
  units: number;
  amount: number;
  due: string;
  status: 'due' | 'paid';
}

interface BoardView {
  board: string;
  consumer: {
    name: string;
    number: string;
    address: string;
    tariff: string;
    loadKw: number;
    office: string;
    feeder: string;
    status: string;
  };
  statements: StatementView[];
  usage: Array<{ period: string; units: number }>;
  notice: string;
  tickets: Array<{ label: string; status: string }>;
}

const voice = createVoiceClient({
  endpoint: '/api/voice',
  actions,
  language: 'en',
  languages: ['en', 'hi', 'ta'],
  devPanel: false,
  onUI: () => {
    void loadBoard();
  },
});

const screen = document.querySelector('#screen');
voice.mount('#voice-mic');
voice.setScope('home');

const asks: Record<string, { transcript: string; stage: string }> = {
  'ask-bill': { transcript: 'What is my electricity bill?', stage: 'bill-card' },
  'ask-pay': { transcript: 'Pay my electricity bill', stage: 'bill-card' },
  'ask-usage': { transcript: 'Show my monthly units', stage: 'usage-card' },
  'ask-supply': { transcript: 'There is no supply at my house', stage: 'supply-card' },
};

function bindAsks(): void {
  for (const [id, ask] of Object.entries(asks)) {
    const button = document.getElementById(id);
    if (!(button instanceof HTMLButtonElement)) continue;
    button.onclick = () => {
      speakToDesk(ask.transcript, ask.stage);
    };
  }
}

function moveTo(id: string): void {
  for (const card of document.querySelectorAll('.is-live')) card.classList.remove('is-live');
  const card = document.getElementById(id);
  if (!card) return;
  card.classList.add('is-live');
  card.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
}

function stageFor(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes('supply') || lower.includes('voltage') || lower.includes('spark')) return 'supply-card';
  if (lower.includes('paid') || lower.includes('bill') || lower.includes('rupee') || lower.includes('due')) return 'bill-card';
  if (lower.includes('unit')) return 'usage-card';
  return 'ledger-card';
}

function counterGreeting(now = new Date()): string {
  const hour = now.getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  return `${hello}. How may I help you?`;
}

const desk = mountBillDesk({
  voice,
  greeting: counterGreeting,
  onOpen: () => moveTo('bill-card'),
  onReply: (text) => moveTo(stageFor(text)),
});

function speakToDesk(transcript: string, stage: string): void {
  voice.prepareSpeech();
  desk.open();
  desk.addLine('you', transcript);
  moveTo(stage);
  desk.setStatus('Looking up the ledger');
  void voice.submitTranscript(transcript);
}

bindAsks();

function inr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

function setText(id: string, value: string): void {
  const node = document.getElementById(id);
  if (node) node.textContent = value;
}

let hadDue = false;

function render(view: BoardView): void {
  const due = view.statements.find((row) => row.status === 'due');
  const latest = view.statements[0];
  setText('who', view.consumer.name);
  setText('number', view.consumer.number);
  setText('address', view.consumer.address);
  setText('tariff', `${view.consumer.tariff} · ${view.consumer.loadKw} kW`);
  setText('office', `${view.consumer.office} · ${view.consumer.feeder}`);
  setText('live', view.consumer.status);
  setText('period', due?.period ?? latest?.period ?? 'No bill');
  setText('units', due ? `${due.units} units` : latest ? `${latest.units} units` : '');
  setText('amount', due ? inr(due.amount) : 'Nothing due');
  setText('due-date', due ? `Due ${due.due}` : latest ? `Last due ${latest.due}` : '');
  setText('bill-state', due ? 'Due' : 'Paid');
  const state = document.getElementById('bill-state');
  state?.classList.toggle('due', Boolean(due));
  state?.classList.toggle('paid', !due);
  const card = document.getElementById('bill-card');
  const justPaid = hadDue && !due;
  hadDue = Boolean(due);
  card?.classList.toggle('settled', !due && view.statements.length > 0);
  if (justPaid) moveTo('bill-card');
  const pay = document.querySelector<HTMLButtonElement>('#ask-pay');
  if (pay) pay.disabled = !due;
  setText('notice', view.notice);

  const bars = document.getElementById('bars');
  if (bars) {
    bars.replaceChildren();
    const peak = Math.max(1, ...view.usage.map((month) => month.units));
    for (const month of view.usage) {
      const column = document.createElement('div');
      column.className = 'month';
      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.style.height = `${Math.max(8, Math.round((month.units / peak) * 120))}px`;
      const units = document.createElement('span');
      units.textContent = String(month.units);
      const label = document.createElement('span');
      label.className = 'month-name';
      label.textContent = month.period;
      column.append(units, bar, label);
      bars.append(column);
    }
  }

  const body = document.getElementById('statement-rows');
  if (body) {
    body.replaceChildren();
    for (const row of view.statements) {
      const tr = document.createElement('tr');
      for (const value of [row.period, String(row.units), inr(row.amount), row.due, row.status === 'due' ? 'Due' : 'Paid']) {
        const cell = document.createElement('td');
        cell.textContent = value;
        if (value === 'Due') cell.className = 'due';
        if (value === 'Paid') cell.className = 'paid';
        tr.append(cell);
      }
      body.append(tr);
    }
  }

  const tickets = document.getElementById('tickets');
  if (tickets) {
    tickets.replaceChildren();
    if (view.tickets.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'quiet';
      empty.textContent = 'No supply complaint on this connection.';
      tickets.append(empty);
    } else {
      for (const ticket of view.tickets) {
        const line = document.createElement('p');
        line.textContent = `${ticket.label} — received`;
        tickets.append(line);
      }
    }
  }
}

async function loadBoard(): Promise<void> {
  const response = await fetch('/api/board');
  const view = (await response.json()) as BoardView;
  render(view);
  bindAsks();
  if (screen instanceof HTMLElement) screen.hidden = false;
}

type PayConfirm = HTMLElement & {
  renderedText(): string;
  close(): void;
};

let interceptedPay = false;
/** The card text already turned into the UPI sheet; the closed card stays in the DOM, so never reopen it. */
let handledPayText = '';
let pinDigits = '';
let payAmount = '';
let payNote = '';

function payConfirm(): PayConfirm | null {
  const node = document.querySelector('vl-confirm');
  return node instanceof HTMLElement ? (node as PayConfirm) : null;
}

function showUpi(screen: 'pay' | 'pin' | 'done'): void {
  const root = document.getElementById('upi');
  if (root) root.hidden = false;
  const pay = document.getElementById('upi-pay');
  const pin = document.getElementById('upi-pin');
  const done = document.getElementById('upi-done');
  if (pay) pay.hidden = screen !== 'pay';
  if (pin) pin.hidden = screen !== 'pin';
  if (done) done.hidden = screen !== 'done';
}

function hideUpi(): void {
  const root = document.getElementById('upi');
  if (root) root.hidden = true;
  interceptedPay = false;
  pinDigits = '';
  paintDots();
}

function parsePayCard(text: string): { amount: string; note: string } | null {
  if (!text.toLowerCase().includes('pay this bill')) return null;
  // Card rows arrive as one run of text ("Period: …Amount: …Connection: …"), so stop at the next label.
  const field = (label: string): string =>
    new RegExp(`${label}:\\s*(.+?)(?=(?:Period|Amount|Connection):|\\n|$)`, 'i').exec(text)?.[1]?.trim() ?? '';
  const amount = field('Amount');
  const period = field('Period');
  const connection = field('Connection');
  return {
    amount: amount.length > 0 ? amount : '₹0',
    note: [period, connection].filter((part) => part.length > 0).join(' · '),
  };
}

function paintDots(): void {
  const dots = document.getElementById('upi-dots');
  if (!dots) return;
  const marks = [...dots.querySelectorAll('i')];
  for (const [index, mark] of marks.entries()) mark.classList.toggle('on', index < pinDigits.length);
}

function watchPay(): void {
  const keys = document.getElementById('upi-keys');
  if (keys && keys.childElementCount === 0) {
    for (const label of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫']) {
      const key = document.createElement('button');
      key.type = 'button';
      key.textContent = label;
      if (label.length === 0) {
        key.disabled = true;
        key.style.visibility = 'hidden';
      }
      key.onclick = () => {
        if (label === '⌫') pinDigits = pinDigits.slice(0, -1);
        else if (pinDigits.length < 4) pinDigits += label;
        paintDots();
        if (pinDigits.length === 4) {
          void voice.approve();
          setText('upi-done-amount', payAmount);
          showUpi('done');
        }
      };
      keys.append(key);
    }
  }
  const go = document.getElementById('upi-continue');
  if (go instanceof HTMLButtonElement) {
    go.onclick = () => {
      pinDigits = '';
      paintDots();
      showUpi('pin');
    };
  }
  const cancel = document.getElementById('upi-cancel');
  if (cancel instanceof HTMLButtonElement) {
    cancel.onclick = () => {
      void voice.reject();
      hideUpi();
    };
  }
  const close = document.getElementById('upi-close');
  if (close instanceof HTMLButtonElement) close.onclick = () => hideUpi();
  window.setInterval(() => {
    if (interceptedPay) return;
    const card = payConfirm();
    if (!card || typeof card.renderedText !== 'function') return;
    const text = card.renderedText();
    if (text === handledPayText) return;
    const parsed = parsePayCard(text);
    if (!parsed) return;
    handledPayText = text;
    interceptedPay = true;
    payAmount = parsed.amount;
    payNote = parsed.note;
    card.close();
    setText('upi-amount', payAmount);
    setText('upi-note', payNote);
    showUpi('pay');
  }, 200);
}

watchPay();
void loadBoard();
