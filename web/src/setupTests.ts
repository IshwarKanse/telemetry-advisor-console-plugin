// Initialises i18next for the unit tests the way the console does, so that t() interpolates
// values and keys that contain ':' or '.' are kept whole.
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';

const i18n = createInstance();

void i18n.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  resources: {},
  keySeparator: false,
  nsSeparator: '~',
  interpolation: { escapeValue: false },
  initAsync: false,
  showSupportNotice: false,
});
