# Security

VoiceLayer keeps execution authority in the app and the user. The model can only propose a tool call.

## Threat model

A caller can send any JSON to the voice routes, including transcripts that try to override policy, fabricated handles, and reused grants. A page origin listed in `allowedOrigins` can present a stolen session token. Browser speech recognition may send audio to the browser vendor. The model can describe data it was given in words that are wrong.

## Guarantees

- Policy runs before a handler. Unknown actions, bad arguments, out-of-scope calls, and unknown handles are rejected with a reason code.
- Handles are opaque. Real ids are substituted before text reaches the model and resolved only when a handler runs.
- Grants are signed on the server, bound to the session, intent, action, and argument hash, and single-use. The browser checks that a grant is present and that the hash matches. It does not hold the signing secret.
- Sensitive actions and writes that require confirmation do not run until the user approves. Yes and no are exact whole-utterance matches, not a model judgment.
- Secrets stay on the server. Audit events store a redacted transcript and a hash, not the raw transcript, raw ids, or the signing secret.
- Form snapshots and model payloads omit field values. Password, OTP, and similar controls are not voice-fillable.

## Non-guarantees

- Browser speech may leave the device. That includes the Web Speech fallback.
- A malicious page whose origin is in `allowedOrigins` can use the user's session token.
- The model can still say something inaccurate about data that a tool result already revealed to it.
