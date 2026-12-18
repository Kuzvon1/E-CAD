import type { Err, Ok } from './contracts/result';
import type { EcadError, ErrorCode, ErrorParams } from './contracts/errors';

/** Erfolgreiches Ergebnis. */
export function ok<T>(value: T): Ok<T> {
  return { ok: true, value };
}

/** Fehlgeschlagenes Ergebnis. */
export function err<E>(error: E): Err<E> {
  return { ok: false, error };
}

/**
 * Baut einen EcadError mit Konventions-Schlüssel `errors.<CODE>`.
 * `detail` ist technisch (englisch, fürs Log), nie für die UI.
 */
export function ecadError(code: ErrorCode, params?: ErrorParams, detail?: string): EcadError {
  return {
    code,
    messageKey: `errors.${code}`,
    ...(params === undefined ? {} : { params }),
    ...(detail === undefined ? {} : { detail }),
  };
}
