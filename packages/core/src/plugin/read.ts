/**
 * Strenges Lesen fremder Eingaben aus Plugins (ADR 0069): nur eigene Felder, keine unbekannten, feste Obergrenzen.
 * Die Leser werfen `Rejection`; `parsePluginInput` macht daraus ein Ergebnis und wirft selbst nie.
 */
import { PluginLimits } from '../contracts/plugin';
import type { EcadResult } from '../contracts/errors';
import { ecadError, err, ok } from '../result';

/** `pluginLimit`: Obergrenze überschritten; `pluginArgument`: Form oder Wert ungültig. */
export type PluginInputReason = 'pluginArgument' | 'pluginLimit';

class Rejection extends Error {
  constructor(
    readonly reason: PluginInputReason,
    readonly field: string,
  ) {
    super(`${reason} at ${field}`);
  }
}

export function reject(field: string, reason: PluginInputReason = 'pluginArgument'): never {
  throw new Rejection(reason, field);
}

export type Fields = Readonly<Record<string, unknown>>;

export interface InputReader {
  /** Schlichtes Objekt mit genau diesen Feldern; fehlende wahlfreie Felder sind `undefined`. */
  object(
    v: unknown,
    field: string,
    required: readonly string[],
    optional?: readonly string[],
  ): Fields;
  /** Freie Schlüssel; liefert Paare in Eingabereihenfolge. */
  entries(v: unknown, field: string, maxEntries: number): [string, unknown][];
  array(v: unknown, field: string, max: number): unknown[];
  /** Jede Zeichenkette zählt zusätzlich auf die Gesamtgröße aller Texte eines Aufrufs. */
  text(v: unknown, field: string, max: number, min?: number): string;
}

const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v) as unknown;
  return proto === Object.prototype || proto === null;
};

function createReader(): InputReader {
  let budget: number = PluginLimits.maxMessageBytes;
  const text = (v: unknown, field: string, max: number, min = 0): string => {
    if (typeof v !== 'string') reject(field);
    if (v.length < min) reject(field);
    if (v.length > max) reject(field, 'pluginLimit');
    budget -= v.length;
    if (budget < 0) reject(field, 'pluginLimit');
    return v;
  };
  return {
    text,
    object(v, field, required, optional = []) {
      if (!isPlain(v)) reject(field);
      const out = Object.create(null) as Record<string, unknown>;
      for (const key of Object.keys(v)) {
        if (!required.includes(key) && !optional.includes(key)) reject(`${field}.${key}`);
        out[key] = v[key];
      }
      for (const key of required) if (out[key] === undefined) reject(`${field}.${key}`);
      return out;
    },
    entries(v, field, maxEntries) {
      if (!isPlain(v)) reject(field);
      const keys = Object.keys(v);
      if (keys.length > maxEntries) reject(field, 'pluginLimit');
      return keys.map((k) => [k, v[k]]);
    },
    array(v, field, max) {
      if (!Array.isArray(v)) reject(field);
      if (v.length > max) reject(field, 'pluginLimit');
      // Löcher werden zu `undefined` und fallen bei der Prüfung der Einträge auf.
      return Array.from(v as unknown[]);
    },
  };
}

export function finite(v: unknown, field: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) reject(field);
  if (v < min || v > max) reject(field);
  return v;
}

export function integer(v: unknown, field: string, min: number, max: number): number {
  if (!Number.isSafeInteger(finite(v, field, min, max))) reject(field);
  return v as number;
}

export function parsePluginInput<T>(read: (reader: InputReader) => T): EcadResult<T> {
  try {
    return ok(read(createReader()));
  } catch (e) {
    const reason = e instanceof Rejection ? e.reason : 'pluginArgument';
    const field = e instanceof Rejection ? e.field : '';
    return err(
      ecadError('VALIDATION_FAILED', { reason, field }, `invalid plugin input: ${reason} ${field}`),
    );
  }
}
