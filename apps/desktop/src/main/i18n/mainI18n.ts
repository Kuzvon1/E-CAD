import type { EcadError, Language } from '@ecad/core/contracts';
import { createI18n } from '../../shared/i18n';
import { deliveryTexts } from './deliveryTexts';
import { macroTexts } from './macroTexts';
import { pluginTexts } from './pluginTexts';

export interface MainI18n {
  readonly language: Language;
  readonly t: (key: string, params?: Readonly<Record<string, string | number | boolean>>) => string;
  /** Übersetzt einen EcadError über `messageKey`; unbekannte Schlüssel fallen auf `errors.INTERNAL`. */
  readonly translateError: (error: EcadError) => string;
  readonly setLanguage: (language: Language) => void;
}

export function createMainI18n(initial: Language): MainI18n {
  const instance = createI18n(initial);
  // `deep` ohne Überschreiben: ergänzt nur; die gemeinsamen Ressourcen (Renderer) bleiben maßgeblich.
  for (const bundle of [pluginTexts, macroTexts, deliveryTexts]) {
    for (const [lng, texts] of Object.entries(bundle)) {
      instance.addResourceBundle(lng, 'translation', texts, true, false);
    }
  }
  let language = initial;
  const t: MainI18n['t'] = (key, params) =>
    params === undefined ? instance.t(key) : instance.t(key, params);
  return {
    get language() {
      return language;
    },
    t,
    translateError(error) {
      const key = instance.exists(error.messageKey) ? error.messageKey : 'errors.INTERNAL';
      return t(key, error.params);
    },
    setLanguage(next) {
      language = next;
      void instance.changeLanguage(next);
    },
  };
}
