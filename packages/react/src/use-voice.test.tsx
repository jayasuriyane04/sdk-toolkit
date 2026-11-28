import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useVoice } from './use-voice.js';

describe('useVoice', () => {
  let root: Root | undefined;

  afterEach(() => {
    root?.unmount();
    document.body.replaceChildren();
  });

  it('mounts the microphone and removes it on unmount', async () => {
    const host = document.createElement('div');
    const slot = document.createElement('div');
    slot.id = 'slot';
    document.body.append(host, slot);
    root = createRoot(host);
    await act(async () => {
      root?.render(createElement(Probe));
    });
    expect(slot.querySelector('vl-mic')).not.toBeNull();
    await act(async () => {
      root?.unmount();
    });
    root = undefined;
    expect(slot.querySelector('vl-mic')).toBeNull();
  });
});

function Probe() {
  useVoice({ endpoint: '/api/voice', actions: {}, mount: '#slot' });
  return null;
}
