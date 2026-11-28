import type { AuditEvent } from '@voicelayer/core';

/** Where structured audit events are written. */
export interface AuditSink {
  /** Appends one event. Implementations must not throw on a logging failure. */
  write(event: AuditEvent): void;
}

/** Writes one JSON object per event to stdout. */
export function consoleAuditSink(): AuditSink {
  return {
    write(event) {
      console.info(JSON.stringify(event));
    },
  };
}

const RING_LIMIT = 200;

/** Appends an event to the session ring and the sink. Drops the oldest past 200. */
export function pushAudit(events: AuditEvent[], sink: AuditSink, event: AuditEvent): void {
  events.push(event);
  if (events.length > RING_LIMIT) events.splice(0, events.length - RING_LIMIT);
  try {
    sink.write(event);
  } catch {
    // Audit delivery must not break the turn.
  }
}
