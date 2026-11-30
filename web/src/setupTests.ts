// Initialises i18next for the unit tests the way the console does, so that t() interpolates
// values and keys that contain ':' or '.' are kept whole. The English strings are loaded, so that
// counts take their plural forms (key_one, key_other) from the locale file as in the console.
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';

// A require, because ts-jest compiles to CommonJS without esModuleInterop, so a default import of
// the JSON would be undefined.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const en = require('../locales/en/plugin__telemetry-advisor-console-plugin.json');

const i18n = createInstance();

void i18n.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  resources: { en: { 'plugin__telemetry-advisor-console-plugin': en } },
  keySeparator: false,
  nsSeparator: '~',
  interpolation: { escapeValue: false },
  initAsync: false,
  showSupportNotice: false,
});

// react-router reads TextEncoder when it is imported, and the jsdom environment has none.
if (typeof globalThis.TextEncoder === 'undefined') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { TextDecoder, TextEncoder } = require('util');
  Object.assign(globalThis, { TextDecoder, TextEncoder });
}
