import { createVoiceClient } from '@voicelayer/client';
import { mountBillDesk } from './desk.js';
import { townActions } from './town-actions.js';

interface TownView {
  department: string;
  resident: { name: string; assessment: string; address: string; ward: string };
  dues: {
    property: { period: string; amount: number; due: string; status: string };
    water: { period: string; amount: number; due: string; status: string };
  };
  office: { name: string; address: string; hours: string; phone: string };
}

const voice = createVoiceClient({
  endpoint: '/api/town',
  actions: townActions,
  language: 'en',
  languages: ['en', 'hi', 'ta'],
  devPanel: false,
});

voice.setScope('home');

function inr(amount: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount);
}

function greeting(now = new Date()): string {
  const hour = now.getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  return `${hello}. White Town Civic Desk. How may I help you?`;
}

function stageFor(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes('water')) return 'water-row';
  if (lower.includes('office') || lower.includes('hour') || lower.includes('phone')) return 'office-card';
  return 'tax-row';
}

const desk = mountBillDesk({
  voice,
  greeting,
  kicker: 'Bill desk',
  idle: 'Tap the microphone and ask what you owe.',
  onOpen: () => document.getElementById('tax-row')?.scrollIntoView({ block: 'center' }),
  onReply: (text) => document.getElementById(stageFor(text))?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
});
voice.mount('#voice-mic');

function ask(transcript: string, stage: string): void {
  voice.prepareSpeech();
  desk.open();
  desk.addLine('you', transcript);
  document.getElementById(stage)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  desk.setStatus('Looking that up');
  void voice.submitTranscript(transcript);
}

function paint(view: TownView): void {
  const set = (id: string, value: string) => {
    const node = document.getElementById(id);
    if (node) node.textContent = value;
  };
  set('who', view.resident.name);
  set('assessment', view.resident.assessment);
  set('address', view.resident.address);
  set('ward', view.resident.ward);
  set('tax-amount', inr(view.dues.property.amount));
  set('tax-due', view.dues.property.due);
  set('water-amount', inr(view.dues.water.amount));
  set('water-due', view.dues.water.due);
  set('office-address', view.office.address);
  set('office-hours', view.office.hours);
  set('office-phone', view.office.phone);
}

for (const [id, transcript, stage] of [
  ['ask-dues', 'What do I owe the municipality?', 'tax-row'],
  ['ask-office', 'What are the office hours?', 'office-card'],
] as const) {
  const button = document.getElementById(id);
  if (button instanceof HTMLButtonElement) button.onclick = () => ask(transcript, stage);
}

const response = await fetch('/api/town/info');
paint((await response.json()) as TownView);
