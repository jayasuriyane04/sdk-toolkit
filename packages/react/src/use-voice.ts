import { createVoiceClient, type VoiceClient, type VoiceClientConfig } from '@voicelayer/client';
import { useEffect, useRef, useState } from 'react';

/** Options for {@link useVoice}. `mount` is a CSS selector for the microphone host. */
export interface UseVoiceOptions extends VoiceClientConfig {
  mount?: string;
}

/**
 * Creates one voice client for the lifetime of the component and removes it on unmount.
 * The client is built from the first options object. Change `endpoint` or `mount` to rebuild it.
 */
export function useVoice(options: UseVoiceOptions): VoiceClient | null {
  const [client, setClient] = useState<VoiceClient | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const { endpoint, mount } = options;
  useEffect(() => {
    const current = optionsRef.current;
    const voice = createVoiceClient(current);
    if (current.mount) {
      const target = document.querySelector(current.mount);
      if (target instanceof HTMLElement) voice.mount(target);
    }
    setClient(voice);
    return () => {
      voice.destroy();
      setClient(null);
    };
  }, [endpoint, mount]);
  return client;
}
