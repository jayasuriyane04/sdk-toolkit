# Protocol

All bodies are JSON. Every route except `POST /session` requires `Authorization: Bearer <sessionToken>` and an `Origin` in `allowedOrigins`. Requests use `credentials: omit`. There is no session cookie.

## Routes

- `POST /session` calls `authenticate`. Success returns `{ sessionToken, expiresAt, capabilities: { llm, wispr }, app: { name, vocabulary } }`. A null user is 401.
- `GET /stt-token` returns `{ accessToken, expiresIn }`. A missing `WISPR_API_KEY` is `404 { error: "KEY_NOT_SET" }`. A failed mint is 502. The browser then opens Wispr `client_ws` with that client token. The org key stays on the server. If the socket fails, the client uses the Wispr REST transcription endpoint.
- `POST /turn` accepts `{ transcript, detectedLanguage, scope, forms? }` and returns a `TurnStep`.
- `POST /results` accepts `{ turnId, results: [{ callId, ok, model?, error? }] }`. A body that includes `ui` is rejected.
- `POST /confirm` accepts `{ intentId, decision: "approve" | "reject" }`.
- `GET /events` returns `{ events }` for this session only.
- `OPTIONS` answers CORS. The echoed origin is allowlisted. Allowed headers are `Authorization` and `Content-Type`. Credentials are not allowed.

## TurnStep

```ts
type TurnStep =
  | { type: 'execute'; turnId: string; calls: Array<{ callId: string; action: string; args: unknown; grant?: { intentId: string; argsHash: string; sig: string } }>; ui?: unknown[] }
  | { type: 'confirm'; turnId: string; intent: { intentId: string; action: string; args: unknown; expiresAt: number; require: 'tap' | 'voice'; card?: { title: string; rows: Array<[string, string]> } }; ui?: unknown[] }
  | { type: 'reply'; turnId: string; text: string; lang: string; ui?: unknown[] }
  | { type: 'error'; code: string; message: string };
```

`execute` is only for client-side actions. `args` on `execute` are resolved ids for the app handler. `confirm.args` are the display-safe values. While a voice confirmation is pending, the next utterance is classified in the browser and sent to `POST /confirm`, not `POST /turn`.

## Reason codes

`UNKNOWN_ACTION`, `SCHEMA_INVALID`, `OUT_OF_SCOPE`, `UNKNOWN_HANDLE`, `HANDLE_KIND_MISMATCH`, `LIMIT_EXCEEDED`, `CONFIRM_REQUIRED`, `INTENT_EXPIRED`, `INTENT_REJECTED`, `ARGS_MISMATCH`, `GRANT_INVALID`, `GRANT_REUSED`, `UNSOLICITED_RESULT`, `FORM_UNKNOWN`, `FORM_FIELD_FORBIDDEN`, `FORM_FIELD_INVALID`, `KEY_NOT_SET`.
