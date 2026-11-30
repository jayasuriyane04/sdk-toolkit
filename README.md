# VoiceLayer

The model suggests. Your app decides. The user approves.

VoiceLayer is a framework-independent SDK for voice-controlled actions. Policy runs before any handler. Sensitive actions need a signed, single-use grant after the user confirms.

The full specification is [PROMPT.md](PROMPT.md). Threat model: [SECURITY.md](SECURITY.md). HTTP routes: [PROTOCOL.md](PROTOCOL.md).

## Playground

No API keys are required.

```bash
docker compose up
```

Open http://localhost:3000. `docker compose up` serves the demo portal from `examples/board`: a sample electricity portal (bill, usage, pay with a tap-confirmed grant, report a supply problem with a spoken yes) and a municipality page at `/municipality` that reuses the same SDK. All data is sample data and paying does not move money. Set `PORT` to change the port and `PUBLIC_ORIGIN` (for example `https://demo.example.com`) when the demo is served from another origin.

The domain-neutral playground (`examples/playground`) mounts the microphone, the dev panel, and a sample form. Password fields stay out of voice fill. Run it with `npm run build && node examples/playground/dist/server.js`.

## Next.js App Router

Share one action manifest between the server and the client.

```ts
// app/api/voice/[...path]/route.ts
import { voiceServer } from './voice';

export const GET = voiceServer.handler;
export const POST = voiceServer.handler;
```

```ts
// voice.ts
import { createVoiceServer } from '@voicelayer/server';
import { actions } from './actions';

export const voiceServer = createVoiceServer({
  actions,
  app: { name: 'Demo', description: 'What this app does', vocabulary: [] },
  authenticate: async () => ({ userId: 'demo-user' }),
  allowedOrigins: ['http://localhost:3000'],
  serverHandlers: {},
});
```

```ts
'use client';
import { createVoiceClient } from '@voicelayer/client';
import { actions } from './actions';

const voice = createVoiceClient({
  endpoint: '/api/voice',
  actions,
  onUI: (payload) => console.info(payload),
});
voice.mount('#voice-mic');
```

Set `SARVAM_API_KEY`, `WISPR_API_KEY`, and `VOICELAYER_SECRET` in the server environment. See [.env.example](.env.example). The playground reads a repo-root `.env` on startup. `NODE_ENV=production` refuses to boot when `VOICELAYER_SECRET` is missing. Live replies use Sarvam `sarvam-105b-conversations`. `VOICELAYER_MODEL` may be `sarvam-105b` instead.

## Plain HTML

Serve the page and the API from the same origin, then bundle `@voicelayer/client`:

```html
<div id="voice-mic"></div>
<script type="module" src="/app.js"></script>
```

```ts
import { createVoiceClient } from '@voicelayer/client';

const voice = createVoiceClient({
  endpoint: '/api/voice',
  actions,
  devPanel: true,
});
voice.mount('#voice-mic');
```

The browser never receives `VOICELAYER_SECRET`, `SARVAM_API_KEY`, or `WISPR_API_KEY`.

A page can also start the client from the script tag. Host actions, when needed, are `window.voicelayerActions`.

```html
<div id="voice-mic"></div>
<script type="module" src="/app.js" data-endpoint="/api/voice" data-mount="#voice-mic"></script>
```

React apps can use `@voicelayer/react`:

```tsx
import { useVoice } from '@voicelayer/react';

useVoice({ endpoint: '/api/voice', actions, mount: '#voice-mic' });
```
