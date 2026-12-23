/** Reine Logik der Ausgabesprache (ADR 0063): wählbare Sprachen, fehlende Texte, Zeichen ohne Schrift. */
import { listTextUsages, localizeDocument } from '@ecad/core';
import {
  SupportedLanguages,
  type DocumentState,
  type Language,
  type LanguageCode,
  type LanguageSettings,
  type ProjectInfo,
  type ResolveFixedTextLanguage,
} from '@ecad/core/contracts';
import { fontAdvances } from '@ecad/render';

/** Quellsprache (Vorgabe) zuerst, dann die Zielsprachen. */
export function outputLanguages(settings: LanguageSettings): readonly LanguageCode[] {
  return [settings.source, ...settings.targets];
}

/** Feste Texte gibt es in Deutsch und Englisch; andere Sprachen bekommen Englisch. */
export const resolveFixedTextLanguage: ResolveFixedTextLanguage = (language) =>
  SupportedLanguages.find((l): l is Language => l === language) ?? 'en';

/** Verschiedene Zeichen, für die die gebündelte Schrift nichts hat, in Reihenfolge des Auftretens. */
export function charactersWithoutGlyph(texts: Iterable<string>): string[] {
  const advances = fontAdvances();
  const missing = new Set<string>();
  for (const text of texts) {
    for (const char of text) {
      // Umbruch und Tabulator werden nicht als Zeichen gesetzt.
      if (char === '\n' || char === '\r' || char === '\t') continue;
      if (!advances.has(char.codePointAt(0) ?? 0)) missing.add(char);
    }
  }
  return [...missing];
}

export interface OutputLanguageCheck {
  /** Verschiedene Texte, für die der Quelltext ausgegeben wird. */
  readonly missingCount: number;
  /** Zeichen der übersetzbaren Texte, die im PDF als Ersatzzeichen erscheinen. */
  readonly missingGlyphs: readonly string[];
}

export function checkOutputLanguage(
  state: DocumentState,
  projectInfo: ProjectInfo,
  language: LanguageCode,
): OutputLanguageCheck {
  const localized = localizeDocument(state, projectInfo, language);
  const usages = listTextUsages(localized.state, localized.projectInfo, { builtinTexts: true });
  return {
    missingCount: localized.missingCount,
    missingGlyphs: charactersWithoutGlyph(usages.map((u) => u.source)),
  };
}
