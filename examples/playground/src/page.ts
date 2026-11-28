import { createVoiceClient } from '@voicelayer/client';
import { actions } from './actions.js';

const output = document.querySelector('#voice-output');
const voice = createVoiceClient({
  endpoint: '/api/voice',
  actions,
  languages: ['hi', 'ta', 'en'],
  forms: 'opt-in',
  formLanguage: 'en',
  devPanel: true,
  onUI: (payload) => {
    if (output) output.textContent = JSON.stringify(payload);
  },
});

voice.mount('#voice-mic');
voice.setScope('desk');
