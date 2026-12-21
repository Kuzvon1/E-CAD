import type { EcadError, EcadResult, ErrorParams } from '@ecad/core';
import { ecadError, err, ok } from '@ecad/core';

/**
 * Interner Abbruch beim Lesen einer Importdatei. Wird nur innerhalb von io geworfen und an der
 * öffentlichen Grenze (`guarded`) in ein `VALIDATION_FAILED`-Ergebnis verwandelt: Importdateien sind nicht
 * vertrauenswürdig, der Aufrufer bekommt nie eine Ausnahme (ADR 0037).
 */
export class ImportFailure extends Error {
  readonly reason: string;
  readonly params: ErrorParams;

  constructor(reason: string, detail: string, params: ErrorParams = {}) {
    super(detail);
    this.reason = reason;
    this.params = params;
  }
}

export function fail(reason: string, detail: string, params: ErrorParams = {}): never {
  throw new ImportFailure(reason, detail, params);
}

export function toValidationError(e: unknown): EcadError {
  if (e instanceof ImportFailure) {
    return ecadError('VALIDATION_FAILED', { reason: e.reason, ...e.params }, e.message);
  }
  // Speicher-/Stapelüberlauf oder Programmfehler: nie nach außen werfen.
  const message = e instanceof Error ? `${e.name}: ${e.message}` : 'unknown error';
  return ecadError('VALIDATION_FAILED', { reason: 'unreadable' }, message.slice(0, 300));
}

/** Führt `fn` aus und fängt jede Ausnahme als `VALIDATION_FAILED`. */
export function guarded<T>(fn: () => T): EcadResult<T> {
  try {
    return ok(fn());
  } catch (e) {
    return err(toValidationError(e));
  }
}
