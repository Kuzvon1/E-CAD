import type { FunctionNotationError } from '@ecad/core/contracts';

/** Meldung mit Stelle und fehlerhaftem Stück, z. B. „Stelle 12: „13“ hat die falsche Zahl an Anschlüssen“. */
export function notationText(
  t: (key: string, params: Record<string, string | number>) => string,
  error: Pick<FunctionNotationError, 'reason' | 'position' | 'found'>,
): string {
  return t(`articles.import.notation.${error.reason}`, {
    position: error.position,
    found: error.found,
  });
}
