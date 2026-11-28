import { encodeBase64, pcmToWav } from './wav.js';
import { wisprContext } from './wispr.js';
import { streamWispr, wavPackets, wisprSocketUrl, type WisprSocket } from './wispr-ws.js';
import { describe, expect, it } from 'vitest';

describe('Wispr WebSocket', () => {
  it('sends equal one-second packets and commits the count', async () => {
    const sockets: FakeSocket[] = [];
    const pcm = new Int16Array(WAV_SAMPLES + 10);
    pcm[0] = 1000;
    const transcript = await streamWispr({
      audioBase64: encodeBase64(pcmToWav(pcm)),
      accessToken: 'client-jwt',
      language: 'en',
      languages: ['en'],
      context: wisprContext({ appName: 'Demo', sessionId: 'ses_1', dictionary: ['alpha'] }),
      socket: class {
        constructor(url: string) {
          const socket = new FakeSocket(url);
          sockets.push(socket);
          return socket;
        }
      } as unknown as new (url: string) => WisprSocket,
      timeoutMs: 1_000,
    });
    expect(transcript).toEqual({ text: 'hello there', detectedLanguage: 'en' });
    expect(sockets[0]?.url).toBe(wisprSocketUrl('client-jwt'));
    expect(sockets[0]?.url).not.toContain('org-key');
    const messages = sockets[0]?.sent.map((body) => JSON.parse(body) as { type: string; position?: number; language?: string[] }) ?? [];
    expect(messages[0]).toMatchObject({ type: 'auth', language: ['en'] });
    expect(JSON.stringify(messages[0])).not.toContain('hidden-user');
    expect(messages[1]).toMatchObject({ type: 'append', position: 0 });
    expect(messages[2]).toMatchObject({ type: 'append', position: 1 });
    expect(messages[3]).toEqual({ type: 'commit', total_packets: 2 });
    expect(wavPackets(encodeBase64(pcmToWav(pcm)))).toHaveLength(2);
  });

  it('retries a Tamil session once without a language list', async () => {
    const languages: Array<string[] | undefined> = [];
    let opens = 0;
    await streamWispr({
      audioBase64: encodeBase64(pcmToWav(new Int16Array([1, 2, 3]))),
      accessToken: 'client-jwt',
      language: 'ta',
      languages: ['ta', 'en'],
      context: wisprContext({ appName: 'Demo', sessionId: 'ses_1', dictionary: [] }),
      timeoutMs: 1_000,
      socket: class {
        constructor(url: string) {
          const fail = opens === 0;
          opens += 1;
          return new FakeSocket(url, fail, (language) => languages.push(language));
        }
      } as unknown as new (url: string) => WisprSocket,
    });
    expect(languages[0]).toEqual(['ta', 'en']);
    expect(languages[1]).toBeUndefined();
    expect(opens).toBe(2);
  });
});

const WAV_SAMPLES = 16_000;

class FakeSocket implements WisprSocket {
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: Event) => void) | null = null;
  readonly sent: string[] = [];

  constructor(
    readonly url: string,
    private readonly fail = false,
    private readonly onAuth?: (language: string[] | undefined) => void,
  ) {
    queueMicrotask(() => this.onopen?.(new Event('open')));
  }

  send(data: string): void {
    this.sent.push(data);
    const message = JSON.parse(data) as { type?: string; language?: string[] };
    if (message.type === 'auth') {
      this.onAuth?.(message.language);
      queueMicrotask(() => {
        const body = this.fail ? { status: 'error' } : { status: 'auth' };
        this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(body) }));
      });
    }
    if (message.type === 'commit' && !this.fail) {
      queueMicrotask(() => {
        this.onmessage?.(
          new MessageEvent('message', {
            data: JSON.stringify({ status: 'text', final: true, body: { text: 'hello there', detected_language: 'en' } }),
          }),
        );
      });
    }
  }

  close(): void {
    return undefined;
  }
}
