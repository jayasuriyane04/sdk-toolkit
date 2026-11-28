import { afterEach, describe, expect, it } from 'vitest';
import { createVoiceClient, type VoiceClient } from './client.js';
import { createFormController, setNativeValue } from './forms.js';

afterEach(() => {
  document.body.replaceChildren();
});

describe('form scanning', () => {
  it('reads labels, keeps pincode, and omits secret fields and their values', () => {
    document.body.innerHTML = `
      <form id="profile" data-voicelayer>
        <label for="person">Person</label>
        <input id="person" name="person" value="Ravi" />
        <label>City <input name="city" placeholder="City name" value="Chennai" /></label>
        <input id="mobile" aria-label="Mobile" value="9844123456" />
        <input name="pincode" value="600001" />
        <input name="otp" value="123456" />
        <input type="password" name="secret" value="hidden-secret" />
        <input data-voicelayer="off" name="skip" value="nope" />
        <select id="region" aria-label="Region"><option value="tn">Tamil Nadu</option></select>
        <button type="submit">Save</button>
      </form>
    `;
    const forms = createFormController(() => 'opt-in');
    forms.attach(document);
    const snapshot = forms.snapshots()[0];
    expect(snapshot?.form).toBe('profile');
    const keys = snapshot?.fields.map((field) => field.key);
    expect(keys).toEqual(['person', 'city', 'mobile', 'pincode', 'region']);
    expect(snapshot?.fields.find((field) => field.key === 'person')?.label).toBe('Person');
    expect(snapshot?.fields.find((field) => field.key === 'city')?.label).toBe('City');
    expect(snapshot?.fields.find((field) => field.key === 'mobile')?.label).toBe('Mobile');
    expect(snapshot?.fields.find((field) => field.key === 'region')?.options).toEqual([{ value: 'tn', text: 'Tamil Nadu' }]);
    const encoded = JSON.stringify(snapshot);
    expect(encoded).not.toContain('Ravi');
    expect(encoded).not.toContain('600001');
    expect(encoded).not.toContain('hidden-secret');
    expect(encoded).not.toContain('123456');
    forms.detach();
  });

  it('sets values through the prototype setter, reports validity, and restores on undo', () => {
    const input = document.createElement('input');
    input.id = 'person';
    input.required = true;
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    const assigned: string[] = [];
    Object.defineProperty(HTMLInputElement.prototype, 'value', {
      configurable: true,
      get() {
        return descriptor?.get?.call(this) ?? '';
      },
      set(value: string) {
        assigned.push(value);
        descriptor?.set?.call(this, value);
      },
    });
    const events: string[] = [];
    input.addEventListener('input', () => events.push('input'));
    input.addEventListener('change', () => events.push('change'));
    const form = document.createElement('form');
    form.id = 'profile';
    form.setAttribute('data-voicelayer', '');
    form.append(input);
    document.body.append(form);
    const forms = createFormController(() => 'opt-in');
    try {
      forms.attach(document);
      const filled = forms.fill({ form: 'profile', values: [{ field: 'person', value: 'Ravi' }] });
      expect(assigned).toContain('Ravi');
      expect(events).toEqual(['input', 'change']);
      expect(filled.model).toEqual({ fields: [{ field: 'person', ok: true }] });
      expect(JSON.stringify(filled.model)).not.toContain('Ravi');

      events.length = 0;
      forms.fill({ form: 'profile', values: [{ field: 'person', value: 'Sam' }] });
      forms.undo();
      expect(input.value).toBe('Ravi');
      expect(events).toContain('input');
      expect(events).toContain('change');

      const invalid = forms.fill({ form: 'profile', values: [{ field: 'person', value: '' }] });
      const result = invalid.model as { fields: Array<{ ok: boolean; error?: string }> };
      expect(result.fields[0]?.ok).toBe(false);
      expect(JSON.stringify(invalid.model)).not.toContain('Ravi');
    } finally {
      if (descriptor) Object.defineProperty(HTMLInputElement.prototype, 'value', descriptor);
      forms.detach();
    }
  });

  it('speaks a review without putting values in the model payload', () => {
    document.body.innerHTML = `
      <form id="profile" data-voicelayer>
        <label for="mobile">Mobile</label>
        <input id="mobile" value="9844123456" />
        <button type="submit">Save</button>
      </form>
    `;
    const forms = createFormController(() => 'all');
    forms.attach(document);
    const reviewed = forms.review({ form: 'profile' });
    expect(reviewed.spoken).toContain('9844123456');
    expect(JSON.stringify(reviewed.model)).not.toContain('9844123456');
    expect(reviewed.model).toEqual({ fields: [{ key: 'mobile', filled: true, valid: true }] });
    const submit = document.querySelector('button');
    expect(submit?.style.outline.toLowerCase()).toContain('highlight');
    forms.detach();
  });
});

describe('native value helper', () => {
  it('dispatches input and change', () => {
    const input = document.createElement('input');
    const events: string[] = [];
    input.addEventListener('input', () => events.push('input'));
    input.addEventListener('change', () => events.push('change'));
    setNativeValue(input, 'Ada');
    expect(input.value).toBe('Ada');
    expect(events).toEqual(['input', 'change']);
  });
});

describe('turn snapshots', () => {
  let voice: VoiceClient | undefined;

  afterEach(() => {
    voice?.destroy();
  });

  it('sends structure and labels and leaves the typed value out of the turn', async () => {
    document.body.innerHTML = `
      <form id="profile" data-voicelayer>
        <label for="person">Person</label>
        <input id="person" value="Ravi" />
        <input type="password" name="secret" value="hidden-secret" />
      </form>
    `;
    const seen: unknown[] = [];
    voice = createVoiceClient({
      endpoint: 'http://localhost/api/voice',
      actions: {},
      forms: 'opt-in',
      speech: silent(),
      speaker: silentSpeaker(),
      fetch: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/session')) {
          return json({
            sessionToken: 'tok.sig',
            expiresAt: 1,
            capabilities: { llm: false, wispr: false },
            app: { name: 'Demo', vocabulary: [] },
          });
        }
        seen.push(JSON.parse(String(init?.body ?? '{}')));
        return json({ type: 'reply', turnId: 't1', text: 'Done', lang: 'en' });
      },
    });
    const host = document.createElement('div');
    document.body.append(host);
    voice.mount(host);
    await voice.submitTranscript('hello');
    const body = seen[0] as { forms: Array<{ fields: Array<{ key: string }> }> };
    expect(body.forms[0]?.fields.map((field) => field.key)).toEqual(['person']);
    expect(JSON.stringify(body)).not.toContain('Ravi');
    expect(JSON.stringify(body)).not.toContain('hidden-secret');
  });
});

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

function silent() {
  return {
    available: false,
    start() {
      return undefined;
    },
    stop() {
      return undefined;
    },
    onResult() {
      return undefined;
    },
    onEnd() {
      return undefined;
    },
    onError() {
      return undefined;
    },
  };
}

function silentSpeaker() {
  return {
    speak() {
      return undefined;
    },
    speakReadback() {
      return undefined;
    },
    cancel() {
      return undefined;
    },
  };
}
