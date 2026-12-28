/**
 * Das Handbuchfenster hat kein Preload (ADR 0080) und kennt die Sprache des Programms nicht. Beide Seiten liegen
 * unter `app://ecad/`: Das Hauptfenster legt sie im gemeinsamen `localStorage` ab.
 */
import { DefaultLanguage, type Language } from '@ecad/core/contracts';

export const ManualLanguageKey = 'ecad.manual.language';

export function rememberLanguage(language: string): void {
  try {
    window.localStorage.setItem(ManualLanguageKey, language);
  } catch {
    // Ohne Speicher bleibt es beim Deutschen; im Handbuch umschaltbar.
  }
}

export function readLanguage(): Language {
  try {
    const stored = window.localStorage.getItem(ManualLanguageKey);
    return stored === 'en' || stored === 'de' ? stored : DefaultLanguage;
  } catch {
    return DefaultLanguage;
  }
}
