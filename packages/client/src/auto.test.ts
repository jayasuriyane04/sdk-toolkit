import { describe, expect, it } from 'vitest';
import { initVoiceFromScript } from './auto.js';

describe('script init', () => {
  it('mounts a microphone from data-endpoint', () => {
    document.body.innerHTML = '<div id="slot"></div>';
    const script = document.createElement('script');
    script.dataset['endpoint'] = '/api/voice';
    script.dataset['mount'] = '#slot';
    script.dataset['devPanel'] = 'true';
    document.body.append(script);
    initVoiceFromScript(script);
    expect(document.querySelector('#slot vl-mic')).not.toBeNull();
    expect(document.querySelector('vl-devpanel')).not.toBeNull();
    document.body.replaceChildren();
  });
});
