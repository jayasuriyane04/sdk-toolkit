# Decisions

Secure choices already made. Do not reopen them.

- Client executors check grant presence and `argsHash` only. They do not hold `VOICELAYER_SECRET`.
- Voice yes/no matching is exact on the whole utterance. Substring matches do not approve.
- A pending voice confirmation consumes the next utterance via `POST /confirm`, not `POST /turn`.
- Sensitive intent creation counts toward `sensitivePerSession`.
- Grants are consumed before the handler runs and stay consumed if it throws.
- Execution args come from the stored intent, not from the client.
- `form_review` and `form_fill` model payloads omit field values. Validation errors have the submitted value stripped if the browser message includes it.
- Form snapshots include field structure and option labels, never current values.
- `ui` never leaves the browser except for `ui` produced by server handlers, which the server forwards to the client on the next step and does not put in model history.
- If one tool call in an assistant message needs confirmation, do not execute that call or any later call in that message. Earlier policy-`allow` server calls in that message may already have run. Return the `confirm` step immediately.
- HMAC and hash compares are timing-safe.
- In development, a missing `VOICELAYER_SECRET` is generated once per process and a warning is printed. When `NODE_ENV=production`, refuse to start if it is missing. Never print the secret.

## P2

- Wispr streaming uses `wss://platform-api.wisprflow.ai/api/v1/dash/client_ws?client_key=Bearer%20<client token>`. The first message is `auth`. Audio is then `append` messages whose `audio_packets` each hold one one-second WAV, followed by `commit`. The docs table also shows a shorter `audio` field; the step-by-step example is the shape that was implemented. A failed socket falls back to the REST transcription path. Hindi and Tamil retry once without `language`.
- `<script data-endpoint>` mounts the client. `data-mount`, `data-dev-panel`, and `data-forms` are optional. Action manifests can be supplied as `window.voicelayerActions`.
- `@voicelayer/react` exports `useVoice`. It creates one client and destroys it on unmount.

## M9

- Transcripts are normalized before they are stored. A focused field with `inputMode: "numeric-amount"`, or an utterance that is only an amount phrase, uses amount mode. Everything else uses digits mode.
- After normalization, each run of 6 or more digits becomes a stable `spoken_number` handle plus a label `‹N1›`. The label's index is not the spoken number. The digit run is stored on the session and substituted back only in handler arguments. Redaction still treats 8 or more leftover digits as sensitive; that threshold was not lowered.

## M8

- The playground container does not set `NODE_ENV=production`. With no `.env`, the process generates `VOICELAYER_SECRET` once and does not print it. A production host that sets `NODE_ENV=production` must supply the secret.
- The sample confirm card shows the item name. The stored id is not written into the card.

## M7

- `<vl-devpanel>` uses a closed shadow root and text nodes. Ctrl+Shift+V toggles it. `devPanel: true` opens it on mount. It polls `GET /events` once a second for the current session.
- A policy event with no reason is allow and green. `CONFIRM_REQUIRED` is amber. Any other policy reason is a block and red.

## M6

- `form_fill` and `form_review` stay client tools with confirmation `none`. The client runs them even when the host manifest does not list them. A host that defines those names is still rejected by the server at startup.
- Snapshots list focused or visible forms and contain labels, types, options, and filled/valid flags. Current values stay out of the snapshot and out of the model payload. `voice.setScope` remains the app scope; form tools match every scope.
- Filling uses the prototype `value` setter, then `input` and `change`. Radios and checkboxes use `click()`. The submit control is scrolled into view and highlighted. It is never clicked.
- `voice.undo()` restores the previous control state and dispatches the same events. Review speech uses grouped digits. The model receives keys and flags only.

## M5

- Checked `https://api-docs.wisprflow.ai` on 2026-11-28. `POST /generate_access_token` still takes `{ client_id, duration_secs }` and returns `{ access_token, expires_in }`. `POST /client_api` still takes base64 16 kHz WAV, a language list, and `context`. No wire-format change was required. `duration_secs` is 900. Optional `metadata` is not sent.
- A missing `WISPR_API_KEY` stays `404 { error: 'KEY_NOT_SET' }` and does not call Wispr. A failed mint is `502 STT_UNAVAILABLE`. The browser then uses Web Speech and shows the chrome fallback string. The org key is not in either response.
- A failed Hindi or Tamil transcription is retried once with `language` omitted. Audio over 25 MB or 6 minutes is not sent.

## M4

- The client checks that a grant object is present and that `argsHash` matches `argsHash(args)` with `timingSafeEqualString`. It does not check the HMAC, because that would require `VOICELAYER_SECRET` in the browser.
- Reads, and writes whose confirmation is `none`, run without a grant. A sensitive action, or a write whose confirmation is not `none`, does not call the handler when the grant is missing (`GRANT_INVALID`) or the hash differs (`ARGS_MISMATCH`).
- While a voice confirmation is pending, the next transcript is classified locally and is not posted to `POST /turn`. `unclear` re-asks and does not approve. A tap confirmation ignores speech. After `expiresAt`, the client posts neither approve nor reject.
- The same `callId` is executed once. Result posts omit `ui`. `fetch` uses `credentials: 'omit'`.
- Form snapshots are sent as an empty list until scanning exists. `undo` and `devPanel` are accepted and do nothing until those milestones.
- WAV output is mono 16-bit PCM with a 44-byte header. Samples at or past 60 seconds are dropped. Capture is skipped when `getUserMedia` or `AudioContext` is missing.

## Sarvam

- Live turns call `POST https://api.sarvam.ai/v1/chat/completions`. The default model is `sarvam-105b-conversations`. `VOICELAYER_MODEL` may select `sarvam-105b` only.
- The subscription key stays in `SARVAM_API_KEY`. The server sends it as `api-subscription-key` and as `Authorization: Bearer`, because the current chat-completions reference lists both. It is never sent to the browser.
- Requests omit `temperature` and `reasoning_effort`, so each model keeps its API default. `sarvam-105b-conversations` does not think. Tool results stored on user messages are sent as `role: "tool"`.
- HTTP 429 is retried once. HTTP 403 `invalid_api_key_error` becomes a friendly `KEY_NOT_SET` turn and does not crash the playground.
- When `SARVAM_API_KEY` is set, the microphone records WAV audio and `POST /transcribe` sends it to `https://api.sarvam.ai/speech-to-text` (`saaras:v4`, `language_code=unknown`). The key stays on the server. An empty result or a browser-speech end with no transcript leaves the mic instead of staying on transcribing.
- Client energy VAD (800 ms pause, 250 ms min speech) ends a take without a second tap. Replies speak through `POST /text-to-speech/stream` (`bulbul:v4-flash`, `simran_en_customer`, linear16 PCM). REST WAV is the fallback. The LLM retries once on a generic failure. `beginTalk` greets, listens, answers, then listens again until `endTalk`.

## M3

- The Claude API model id is `claude-opus-5-5`. `VOICELAYER_MODEL` overrides it. Requests set `output_config.effort` to `low`, omit `thinking`, and omit `speed` unless `createVoiceServer({ anthropic: { speed: 'fast' } })` is set. `max_tokens` is 2048.
- `@anthropic-ai/sdk` 1.14.0 has no `fallbacks` field, so the `server-side-fallback-2026-07-01` beta is not sent.
- The installed SDK types `MessageParam` with a `system` role, so per-turn system messages stay `system` on the wire. Thinking blocks keep the `signature` the API requires when they are sent back.

## M2

- Policy checks run in this order: known action, unknown keys, Zod, scope, handle resolution, form rules, tool-step and sensitive limits, then confirmation tier. A syntactically valid handle that is simply out of scope is `OUT_OF_SCOPE` before the handle map is consulted. A regex failure that is only a handle string is reclassified as `UNKNOWN_HANDLE` or `HANDLE_KIND_MISMATCH` so a handle of another kind is not reported as a generic schema error.
- `form_fill` and `form_review` are reserved built-ins. A host manifest that already uses those names fails at startup. Field names that match the shared secret-field rule are `FORM_FIELD_FORBIDDEN` even when the snapshot omitted the field.
- One real id keeps one public handle for the life of the session. Handle suffixes are rejected when they contain eight digits in a row, so redaction cannot eat them.
- Client calls in one assistant message are dispatched one at a time. Calls after a confirmation in that message are not executed. A new `POST /turn` is rejected while a turn is still open. Transcripts longer than 20,000 characters and bodies larger than 1,000,000 bytes are rejected. Tool text stored for the model is capped at 20,000 characters.
- `GET /stt-token` returns `KEY_NOT_SET` when `WISPR_API_KEY` is absent. Minting a Wispr token is left to M5; a configured key returns `NOT_READY` rather than a browser credential.
- `llm` in the session payload is true only when `SARVAM_API_KEY` is set. Tests inject `MockLLM` without advertising a live model.
- Results that include `ui` are rejected with `SCHEMA_INVALID`. Idempotency keys are recorded before the handler runs.

## M1

- `allowFreeform` is accepted only on non-sensitive actions, and only with a non-empty reason. A sensitive action that sets it throws. The closed-leaf rule is a security control and cannot be switched off for `sensitive`.
- A single string literal is an allowed sensitive leaf. It is a closed set of one value.
- Arrays and tuples of allowed leaves are allowed. Arrays of free-form strings or numbers are rejected. `catch`, `record`, `lazy`, and pipes are rejected because they can hide or widen a free-form value.
- Action names must match `[a-z][a-z0-9_]{0,63}`. Descriptions must be non-empty. Scope entries must be non-empty strings. An empty scope list is allowed and matches nothing.
- Optional object fields become nullable and required in the model JSON Schema. `pattern`, `default`, `$schema`, and `x-vl-*` keywords are removed from that schema. Zod still enforces the pattern.
- Canonical JSON omits undefined object keys, turns undefined array elements into `null`, and rejects non-finite numbers and non-plain objects.
- Hashing uses `@noble/hashes` so the same sync SHA-256 runs in the browser and on the server. String compares go through a constant-time loop.
- Redaction shields tokens shaped like opaque handles before the digit pass, so a digit-only handle suffix is not eaten. Spaced or dashed runs are redacted when they are an Aadhaar-like group of 12, a Luhn-valid 13–19 digit card, or a 10-digit mobile (optional `+91` / leading `0`), including a mobile whose digits contain single separators. Other spaced numbers shorter than a card stay. PAN matching is case-insensitive. `data-voicelayer="off"` is matched case-insensitively.
- In digits mode, native digits are transliterated to ASCII even when the surrounding words do not meet the four-token threshold. A multiplier applies only to a single following digit. Amount mode skips the English word `and`, accepts `million` as a scale, treats Tamil digit words as units, and throws `NumberNormalizeError` when the utterance is not entirely an amount. Decimal math is done in micros so `0.25` and `0.5` stay exact.

## M0

- TypeScript is pinned to the 5.9 line. The spec requires TypeScript 5, and `typescript-eslint` 8.74 only accepts TypeScript below 6.1. The current TypeScript 7 release is outside both constraints.
- Vitest projects split the client package onto jsdom and core plus server onto node, matching the spec's test environments.
- `check:neutral` scans only `packages/*/src`, case-insensitively, with word-boundary regexes, and prints `file:line` on a hit.

## Review fixes (2026-11-30)

- In hands-free talk mode a voice confirmation only set the mic display to `listening`; no capture started, so a spoken yes was never heard. The client now speaks the card title plus the yes/no prompt, then opens the microphone for the answer. A tap confirmation still does not listen.
- Yes/no words include Hindi and Tamil native script (`हाँ`, `नहीं`, `ஆமா`, `இல்லை`, …), because Sarvam returns native script. Matching is still exact on the whole utterance; the danda `।` is stripped like other end punctuation.
- Browsers omit `Origin` on same-origin GET requests, so `GET /events` and `GET /stt-token` were rejected with 403. A request without `Origin` now uses its own URL origin only when `Sec-Fetch-Site: same-origin`, and that origin must still be in `allowedOrigins`. Cross-site or bare requests stay 403.
- Demo: `show_account` gives the model `connection: ending NNNN` instead of the full number and address. The UPI sheet parses card rows that arrive without separators and never reopens a card it already handled. Department names are fictional and the pages say they are not government websites. `PORT` and `PUBLIC_ORIGIN` configure the demo server; Docker runs the demo portal.
