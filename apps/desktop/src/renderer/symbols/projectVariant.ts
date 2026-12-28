/**
 * Hinweis „andere Fassung im Projekt“ (ADR 0014): Führt das Projekt unter Bibliothek und Schlüssel eines
 * mitgelieferten oder importierten Symbols eine abweichende Definition, benutzt auch das Platzieren aus der
 * Bibliothek diese Fassung.
 */
import { canonicalJson } from '@ecad/core';
import type { DocumentState, SymbolSource } from '@ecad/core/contracts';

export function projectHasOtherVersion(state: DocumentState | null, source: SymbolSource): boolean {
  if (state === null || source.type !== 'library') return false;
  for (const symbol of state.projectSymbols.values()) {
    if (symbol.libraryId === source.libraryId && symbol.definition.key === source.definition.key) {
      return canonicalJson(symbol.definition) !== canonicalJson(source.definition);
    }
  }
  return false;
}
