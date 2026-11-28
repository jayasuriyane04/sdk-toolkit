# SDK-TOOLKIT

Build spec for a secure voice-action SDK. This repository starts as the plan. The SDK is implemented from this spec, in this root, milestone by milestone.

Positioning: **the model suggests, the app decides, the user approves.**

## How to build

1. Open this repository in a coding agent, in an empty working tree that already contains this file and [PROMPT.md](PROMPT.md).
2. Tell the agent to follow [PROMPT.md](PROMPT.md) exactly.
3. Run one milestone at a time: `do M0`, then `now M1`, and so on.
4. Stop after **M2** and review the security core before continuing. That milestone is the product.

Do not bring in code from anywhere else. Do not build a product app. The only app is the domain-neutral playground in the spec.

## Milestones

| Milestone | Outcome | Exit check |
| --- | --- | --- |
| M0 | Workspaces, tsup, Vitest, lint, typecheck, `check:neutral` | `build`, `test`, `typecheck`, `check:neutral` pass |
| M1 | `@voicelayer/core`: actions, handles, protocol types, hashing, redaction, JSON Schema | Core tests pass, including the sensitive-input rule |
| M2 | `@voicelayer/server`: sessions, policy, handles, grants, audit, MockLLM, HTTP, attack suite | Every attack test asserts a reason code and that no handler ran |
| M3 | Anthropic adapter behind `LLMAdapter` | MockLLM remains the test adapter; live calls only when a key is set |
| M4 | `@voicelayer/client`: transport, executor, mic, WAV, Web Speech, TTS, confirm, yes/no list | jsdom tests pass, including grant checks in the executor |
| M5 | Wispr STT and `GET /stt-token` | Missing key falls back to browser speech |
| M6 | Level 1 voice forms on the same policy engine | Password and OTP fields cannot be filled; pincode can |
| M7 | `<vl-devpanel>` and `GET /events` | Panel reads redacted audit events only |
| M8 | Playground, Docker, README, SECURITY.md, PROTOCOL.md | `docker compose up` serves `:3000` with no `.env` |
| M9 | Number normalization and `spoken_number` handles | At least 40 table-driven tests pass |
| P2 | Optional, only after M9 is green | Wispr WebSocket, script-tag init, React hooks, Playwright |

## Definition of done

- `npm run build && npm test && npm run typecheck && npm run check:neutral` all pass.
- `docker compose up` serves the playground at http://localhost:3000 with no `.env`.
- With keys set, a spoken name and mobile number fill the sample form, the read-back matches the screen, and attack transcripts show as blocked in the dev panel.

The full rules, API, protocol, and security tests are in [PROMPT.md](PROMPT.md).
