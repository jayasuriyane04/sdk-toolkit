import type { AuditEvent } from '@voicelayer/core';

/** Green, amber, and red for allow, confirm, and block. */
export function policyColor(reason: string | undefined): string {
  if (!reason) return 'green';
  if (reason === 'CONFIRM_REQUIRED') return '#b45309';
  return '#b91c1c';
}

/**
 * Audit viewer. Closed shadow DOM. Event fields are text nodes, never parsed as HTML.
 */
export class VlDevPanel extends HTMLElement {
  private readonly root: ShadowRoot;
  private readonly list: HTMLElement;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = ':host { display: block; font: 0.875rem/1.4 ui-monospace, monospace; } p { margin: 0.25rem 0; white-space: pre-wrap; }';
    this.list = document.createElement('div');
    this.root.append(style, this.list);
  }

  /** Replaces the visible rows with the session audit events. */
  show(events: readonly AuditEvent[]): void {
    this.list.replaceChildren();
    for (const event of events) {
      const row = document.createElement('p');
      row.textContent = eventLine(event);
      if (event.type === 'policy') row.style.color = policyColor(event.reason);
      this.list.append(row);
    }
  }

  /** Visible text, including any markup characters stored in the audit fields. */
  renderedText(): string {
    return this.list.textContent ?? '';
  }

  /** Row colors in display sequence. Policy rows are green, amber, or red. */
  rowColors(): string[] {
    return [...this.list.querySelectorAll('p')].map((row) => (row instanceof HTMLElement ? row.style.color : ''));
  }
}

function eventLine(event: AuditEvent): string {
  const parts: string[] = [event.type];
  if (event.type === 'policy') parts.push(event.reason ?? 'allow');
  if (event.action) parts.push(event.action);
  if (event.reason && event.type !== 'policy') parts.push(event.reason);
  if (event.redactedText) parts.push(event.redactedText);
  if (event.intentId) parts.push(event.intentId);
  if (event.callId) parts.push(event.callId);
  if (event.latencyMs) {
    const latency = event.latencyMs;
    parts.push(`stt ${latency.stt ?? 0} llm ${latency.llm ?? 0} action ${latency.action ?? 0}`);
  }
  return parts.join(' ');
}
