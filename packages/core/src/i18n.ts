/** Locales that ship with SDK chrome strings. */
export const CHROME_LOCALES = ['en', 'hi', 'ta'] as const;

/** A locale the custom elements know how to render. */
export type ChromeLocale = (typeof CHROME_LOCALES)[number];

/** Short UI strings owned by the SDK, not by the host product. */
export interface ChromeStrings {
  micStart: string;
  micStop: string;
  listening: string;
  heard: string;
  approve: string;
  cancel: string;
  expired: string;
  /** Shown when Wispr is unavailable and browser speech is used instead. */
  wisprFallback: string;
}

/** Chrome copy for English, Hindi, and Tamil. */
export const CHROME_STRINGS: Record<ChromeLocale, ChromeStrings> = {
  en: {
    micStart: 'Start microphone',
    micStop: 'Stop microphone',
    listening: 'Listening',
    heard: 'Heard',
    approve: 'Approve',
    cancel: 'Cancel',
    expired: 'Expired',
    wisprFallback: 'WISPR_API_KEY not set — using browser speech',
  },
  hi: {
    micStart: 'माइक्रोफ़ोन शुरू करें',
    micStop: 'माइक्रोफ़ोन रोकें',
    listening: 'सुन रहे हैं',
    heard: 'सुना गया',
    approve: 'स्वीकार करें',
    cancel: 'रद्द करें',
    expired: 'समय समाप्त',
    wisprFallback: 'WISPR_API_KEY सेट नहीं है — ब्राउज़र वाक् का उपयोग हो रहा है',
  },
  ta: {
    micStart: 'ஒலிவாங்கியைத் தொடங்கு',
    micStop: 'ஒலிவாங்கியை நிறுத்து',
    listening: 'கேட்கிறது',
    heard: 'கேட்டது',
    approve: 'ஒப்புதல்',
    cancel: 'ரத்து செய்',
    expired: 'காலாவதியானது',
    wisprFallback: 'WISPR_API_KEY அமைக்கப்படவில்லை — உலாவி பேச்சு பயன்படுத்தப்படுகிறது',
  },
};

/**
 * Returns the chrome strings for a supported locale.
 */
export function chromeStrings(locale: ChromeLocale): ChromeStrings {
  return CHROME_STRINGS[locale];
}
