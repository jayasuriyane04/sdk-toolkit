import { createVoiceClient, type VoiceClientConfig } from './client.js';

/**
 * Starts a voice client from a script tag.
 * `<script data-endpoint="/api/voice" data-mount="#voice-mic">`.
 * `data-dev-panel="true"` opens the audit panel. `data-forms` is `opt-in`, `all`, or `off`.
 */
export function initVoiceFromScript(script: HTMLScriptElement): void {
  const endpoint = script.dataset['endpoint'];
  if (!endpoint) return;
  const mount = script.dataset['mount'] || '#voice-mic';
  const forms = script.dataset['forms'];
  const languages = script.dataset['languages']
    ?.split(',')
    .map((language) => language.trim())
    .filter((language) => language.length > 0);
  const config: VoiceClientConfig = {
    endpoint,
    actions: actionsFromWindow(),
    devPanel: script.dataset['devPanel'] === 'true',
  };
  if (forms === 'opt-in' || forms === 'all' || forms === 'off') config.forms = forms;
  if (languages && languages.length > 0) config.languages = languages;
  const voice = createVoiceClient(config);
  const target = document.querySelector(mount);
  if (target instanceof HTMLElement) voice.mount(target);
}

/** Mounts every `script[data-endpoint]` already in the document. */
export function initVoiceScripts(doc: Document = document): void {
  for (const node of doc.querySelectorAll('script[data-endpoint]')) {
    if (node instanceof HTMLScriptElement) initVoiceFromScript(node);
  }
}

function actionsFromWindow(): VoiceClientConfig['actions'] {
  const host = window as unknown as { voicelayerActions?: VoiceClientConfig['actions'] };
  return host.voicelayerActions ?? {};
}
