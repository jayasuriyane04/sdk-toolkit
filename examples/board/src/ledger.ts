/** Sample connection. Nothing here is a real account, and paying does not move money. */
export const boardName = 'Puducherry Power Desk';

export const consumer = {
  name: 'Lakshmi Natarajan',
  number: '094 228 4417',
  address: '27, Mission Street, White Town, Puducherry 605001',
  tariff: 'LT-1A Domestic',
  loadKw: 3,
  office: 'Mudaliarpet Section',
  feeder: 'Mission Street',
  status: 'Live',
};

export interface Statement {
  id: string;
  period: string;
  units: number;
  amount: number;
  due: string;
  status: 'due' | 'paid';
}

export interface UsageMonth {
  period: string;
  units: number;
}

export interface SupplyTicket {
  issue: string;
  label: string;
  status: 'received';
}

const statements: Statement[] = [
  { id: 'stmt-2026-11', period: 'Nov 2026', units: 286, amount: 2140, due: '12 Dec 2026', status: 'due' },
  { id: 'stmt-2026-10', period: 'Oct 2026', units: 241, amount: 1780, due: '10 Nov 2026', status: 'paid' },
  { id: 'stmt-2026-09', period: 'Sep 2026', units: 268, amount: 1960, due: '12 Oct 2026', status: 'paid' },
  { id: 'stmt-2026-08', period: 'Aug 2026', units: 252, amount: 1840, due: '11 Sep 2026', status: 'paid' },
  { id: 'stmt-2026-07', period: 'Jul 2026', units: 231, amount: 1690, due: '12 Aug 2026', status: 'paid' },
  { id: 'stmt-2026-06', period: 'Jun 2026', units: 248, amount: 1810, due: '10 Jul 2026', status: 'paid' },
];

const tickets: SupplyTicket[] = [];

const issueLabels: Record<string, string> = {
  no_supply: 'No supply',
  low_voltage: 'Low voltage',
  meter: 'Meter problem',
  sparking: 'Sparking at the pole',
};

export function inr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function dueStatement(): Statement | undefined {
  return statements.find((row) => row.status === 'due');
}

export function statementById(id: string): Statement | undefined {
  return statements.find((row) => row.id === id);
}

export function listStatements(): readonly Statement[] {
  return statements;
}

export function usageMonths(): UsageMonth[] {
  return [...statements].reverse().map((row) => ({ period: row.period.slice(0, 3), units: row.units }));
}

/** Marks a due statement paid. A second attempt stays paid and does not change the amount. */
export function settle(id: string): Statement | undefined {
  const row = statementById(id);
  if (!row) return undefined;
  if (row.status === 'due') row.status = 'paid';
  return row;
}

export function fileTicket(issue: string): SupplyTicket {
  const ticket: SupplyTicket = {
    issue,
    label: issueLabels[issue] ?? issue,
    status: 'received',
  };
  tickets.unshift(ticket);
  return ticket;
}

export function boardView() {
  return {
    board: boardName,
    consumer,
    statements: statements.map((row) => ({
      period: row.period,
      units: row.units,
      amount: row.amount,
      due: row.due,
      status: row.status,
    })),
    usage: usageMonths(),
    notice: 'No planned outage on the Mission Street feeder.',
    tickets: tickets.map((ticket) => ({ label: ticket.label, status: ticket.status })),
  };
}
