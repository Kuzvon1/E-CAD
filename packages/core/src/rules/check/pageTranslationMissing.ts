import type { CheckContext, Finding } from './context';

/**
 * `page.translationMissing` (M10): Text ohne Übersetzung in eine Zielsprache des Projekts.
 * M10: T2b – braucht Zielsprachen und Wörterbuch aus dem Dokumentmodell (T1) und dem Sammeln der Texte (T3).
 */
export function checkPageTranslationMissing(_ctx: CheckContext): Finding[] {
  return [];
}
