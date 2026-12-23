/**
 * Ausgabe in gewählter Sprache (ADR 0063): eine Sicht zum Ausgeben und Anzeigen, nie Grundlage eines Befehls.
 * Das Projekt wird dabei nicht verändert.
 */
import { localizeDocument } from '@ecad/core';
import type {
  ConnectivityModel,
  DocumentState,
  Language,
  LanguageCode,
  ProjectInfo,
  ReportPageSet,
  Translation,
} from '@ecad/core/contracts';
import { ReportPageService } from '../reports/ReportPageService';
import { resolveFixedTextLanguage } from './outputLanguage';

export interface OutputDocument {
  /** Gewählte Sprache; `null`: Das Projekt hat keine Zielsprache, alles bleibt wie ohne Sprachwahl. */
  readonly code: LanguageCode | null;
  readonly state: DocumentState;
  readonly projectInfo: ProjectInfo | null;
  /** Sprache der festen Texte, Zahlen und Daten. */
  readonly language: Language;
  /** Nur bei gewählter Sprache: Datum und Status der Revisionen im Schriftfeld. */
  readonly textLanguage?: Language | undefined;
  /** Wörterbuch des bearbeiteten Stands (auch für abgelegte Stände). */
  readonly translations: readonly Translation[];
}

export const hasTargetLanguages = (state: DocumentState | null): boolean =>
  (state?.settings.languages.targets.length ?? 0) > 0;

/**
 * Kürzel der Ausgabesprache: die gewählte Zielsprache, sonst die Quellsprache (auch, wenn die gewählte
 * inzwischen entfernt wurde). `null`, wenn das Projekt keine Zielsprache hat.
 */
export function outputCode(
  state: DocumentState | null,
  choice: LanguageCode | null,
): LanguageCode | null {
  if (state === null || !hasTargetLanguages(state)) return null;
  const { source, targets } = state.settings.languages;
  return choice !== null && targets.includes(choice) ? choice : source;
}

/** `choice === null` oder keine Zielsprache: Ausgabe wie bisher in der Sprache der Oberfläche. */
export function outputDocument(
  state: DocumentState,
  projectInfo: ProjectInfo | null,
  choice: LanguageCode | null,
  uiLanguage: Language,
): OutputDocument {
  const translations = [...state.translations.values()];
  const code = outputCode(state, choice);
  if (code === null) {
    return { code, state, projectInfo, language: uiLanguage, translations };
  }
  const language = resolveFixedTextLanguage(code);
  const fixed = { code, language, textLanguage: language, translations };
  if (projectInfo === null) return { ...fixed, state, projectInfo };
  const localized = localizeDocument(state, projectInfo, code);
  return { ...fixed, state: localized.state, projectInfo: localized.projectInfo };
}

/** Dateiname mit Sprachkürzel, z. B. `Förderband_en`. */
export function nameWithLanguage(name: string, code: LanguageCode | null): string {
  if (code === null) return name;
  // Der Name bleibt höchstens 100 Zeichen lang, das Kürzel geht nie verloren.
  return `${name.slice(0, 99 - code.length).replace(/[\uD800-\uDBFF]$/, '')}_${code}`;
}

/** Berichtsseiten einer Sprachsicht, einmal vollständig gerechnet. */
export function outputReportPages(
  output: OutputDocument,
  connectivity: ConnectivityModel,
): ReportPageSet | null {
  const service = new ReportPageService({
    source: {
      state: output.state,
      // Netze und Verbindungen sind in jeder Sprache dieselben.
      connectivity,
      generation: 0,
      subscribe: () => () => undefined,
      onStateDelta: () => () => undefined,
    },
    getContext: () => ({ projectInfo: output.projectInfo, language: output.language }),
    onError: (cause) => {
      throw cause;
    },
  });
  service.recompute(true);
  return service.getSnapshot().set;
}
