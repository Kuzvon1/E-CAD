import { withStrippedUnknownFields } from './primitives';

/**
 * Ladetoleranz für Austauschdateien (ADR 0023): `reject` (Standard) lehnt unbekannte Felder ab
 * (`unknownField`), `strip` entfernt sie und meldet ihre Pfade als Warnliste. Unbekannte WERTE bekannter
 * Felder bleiben in beiden Modi ein Fehler.
 */
export type UnknownFieldMode = 'reject' | 'strip';

export interface ExchangeFileOptions {
  readonly unknownFields: UnknownFieldMode;
}

/** Ergebnis einer ladetoleranten Prüfung: geprüfter Wert und entfernte Pfade (bei `reject` leer). */
export interface TolerantResult<T> {
  readonly value: T;
  readonly strippedFields: readonly string[];
}

/** Tiefe Kopie von JSON-Werten (Objekte und Arrays; alles andere wird übernommen). */
function cloneJson(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(cloneJson);
  if (typeof v === 'object' && v !== null) {
    // fromEntries legt eigene Eigenschaften an (auch für den Schlüssel `__proto__` aus JSON.parse)
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cloneJson(x)]));
  }
  return v;
}

/**
 * Führt `check` im gewünschten Modus aus. Bei `strip` arbeitet die Prüfung auf einer tiefen Kopie (die
 * Eingabe bleibt unverändert); Rückgabe ist der geprüfte (ggf. bereinigte) Wert. Wirft wie `check`.
 */
export function runTolerantCheck(
  raw: unknown,
  mode: UnknownFieldMode,
  check: (value: unknown) => void,
): TolerantResult<unknown> {
  if (mode === 'reject') {
    check(raw);
    return { value: raw, strippedFields: [] };
  }
  const copy = cloneJson(raw);
  const stripped: string[] = [];
  withStrippedUnknownFields(stripped, () => {
    check(copy);
  });
  return { value: copy, strippedFields: stripped };
}
