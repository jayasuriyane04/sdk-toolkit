import { defineActions, z } from '@voicelayer/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createVoiceServer } from './index.js';
import { WISPR_TOKEN_SECS, WISPR_TOKEN_URL } from './wispr.js';

const ORIGIN = 'http://localhost:3000';

const actions = defineActions({
  list_items: {
    description: 'List items',
    risk: 'read',
    scopes: ['*'],
    executor: 'server',
    input: z.object({}),
  },
});

afterEach(() => {
  delete process.env['WISPR_API_KEY'];
});

describe('GET /stt-token', () => {
  it('returns KEY_NOT_SET and does not call Wispr when the org key is missing', async () => {
    delete process.env['WISPR_API_KEY'];
    let called = 0;
    const server = createVoiceServer({
      actions,
      app: { name: 'Demo', description: 'A demo', vocabulary: [] },
      allowedOrigins: [ORIGIN],
      authenticate: () => ({ userId: 'demo-user' }),
      wisprFetch: () => {
        called += 1;
        throw new Error('Wispr should not be called');
      },
    });
    const session = await openSession(server.handler);
    const response = await server.handler(sttRequest(session.token));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'KEY_NOT_SET' });
    expect(called).toBe(0);
  });

  it('accepts a same-origin GET that has no Origin header, and still rejects a cross-site one', async () => {
    delete process.env['WISPR_API_KEY'];
    const server = createVoiceServer({
      actions,
      app: { name: 'Demo', description: 'A demo', vocabulary: [] },
      allowedOrigins: [ORIGIN],
      authenticate: () => ({ userId: 'demo-user' }),
    });
    const session = await openSession(server.handler);
    const url = `${ORIGIN}/api/voice/stt-token`;
    const auth = `Bearer ${session.token}`;
    const same = await server.handler(new Request(url, { headers: { authorization: auth, 'sec-fetch-site': 'same-origin' } }));
    expect(same.status).toBe(404);
    expect(await same.json()).toEqual({ error: 'KEY_NOT_SET' });
    const cross = await server.handler(new Request(url, { headers: { authorization: auth, 'sec-fetch-site': 'cross-site' } }));
    expect(cross.status).toBe(403);
    const bare = await server.handler(new Request(url, { headers: { authorization: auth } }));
    expect(bare.status).toBe(403);
  });

  it('mints a client token with the session id and never returns the org key', async () => {
    process.env['WISPR_API_KEY'] = 'org-key-not-for-the-browser';
    const seen: Array<{ url: string; authorization: string | null; body: unknown }> = [];
    const server = createVoiceServer({
      actions,
      app: { name: 'Demo', description: 'A demo', vocabulary: ['alpha'] },
      allowedOrigins: [ORIGIN],
      authenticate: () => ({ userId: 'demo-user' }),
      wisprFetch: async (input, init) => {
        seen.push({
          url: String(input),
          authorization: new Headers(init?.headers).get('authorization'),
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        return new Response(JSON.stringify({ access_token: 'client-jwt', expires_in: 900 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    const session = await openSession(server.handler);
    const response = await server.handler(sttRequest(session.token));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accessToken: 'client-jwt', expiresIn: 900 });
    expect(seen[0]?.url).toBe(WISPR_TOKEN_URL);
    expect(seen[0]?.authorization).toBe('Bearer org-key-not-for-the-browser');
    expect(seen[0]?.body).toEqual({ client_id: session.sessionId, duration_secs: WISPR_TOKEN_SECS });
    expect(JSON.stringify(seen)).not.toContain('demo-user');
  });
});

async function openSession(handler: (req: Request) => Promise<Response>): Promise<{ token: string; sessionId: string }> {
  const response = await handler(
    new Request('http://localhost:3000/api/voice/session', { method: 'POST', headers: { origin: ORIGIN } }),
  );
  const body = (await response.json()) as { sessionToken: string };
  const payload = JSON.parse(Buffer.from(body.sessionToken.split('.')[0] ?? '', 'base64url').toString('utf8')) as {
    sessionId: string;
  };
  return { token: body.sessionToken, sessionId: payload.sessionId };
}

function sttRequest(token: string): Request {
  return new Request('http://localhost:3000/api/voice/stt-token', {
    method: 'GET',
    headers: { origin: ORIGIN, authorization: `Bearer ${token}` },
  });
}
