import type { ContactCircuit } from '../contracts/crossReference';
import type { ContactKind, FunctionKind } from '../contracts/device';
import type { ContactClass, FunctionMatchLevel } from '../contracts/deviceFunctions';

/**
 * Vergleichstabelle für Belegung, Vergabe, Vorschlag und Tausch (ADR 0086). Nur hier steht, was zueinander passt.
 */

/** Was am Pol verglichen wird; `StockPole` und `DrawnPole` erfüllen beide diese Form. */
export interface PoleFeatures {
  readonly kind: FunctionKind;
  readonly contactKind: ContactKind | null;
  readonly circuit: ContactCircuit | null;
  readonly contactClass: ContactClass | null;
  /** Schreibweise des Artikels. */
  readonly names: readonly string[];
}

const ClassOfKind: Partial<Record<FunctionKind, ContactClass>> = {
  contactNOEarly: 'early',
  contactNCLate: 'late',
  contactNOOnDelay: 'onDelay',
  contactNCOnDelay: 'onDelay',
  contactNOOffDelay: 'offDelay',
  contactNCOffDelay: 'offDelay',
  thermalContactNC: 'overload',
  thermalContactNO: 'overload',
};

/** Funktionsziffern 5, 6, 8 hinter mindestens einer Ordnungsziffer (15/16/18). */
const TimedChangeover: readonly RegExp[] = [/^\d+5$/, /^\d+6$/, /^\d+8$/];

/** Bauart des Kontakts; `names` in der Schreibweise des Artikels. */
export function contactClassOf(
  kind: FunctionKind,
  contactKind: ContactKind | null,
  circuit: ContactCircuit | null,
  names: readonly string[],
): ContactClass | null {
  if (contactKind === null) return null;
  const known = ClassOfKind[kind];
  if (known !== undefined) return known;
  // Hilfskontakt im Schaltzeichen eines Überlastrelais: derselbe Kontakt wie ein einzeln gezeichneter 95/96.
  if (kind === 'overloadRelay' && circuit === 'auxiliary') return 'overload';
  if (
    kind === 'contactCO' &&
    contactKind === 'CO' &&
    TimedChangeover.every((p, i) => p.test(names[i] ?? ''))
  ) {
    return 'timed';
  }
  return 'standard';
}

/** Diese Spulen vertreten einander: Die Kurzschreibweise `Spule` nennt die Bauart nicht. */
const CoilKinds: ReadonlySet<FunctionKind> = new Set(['coil', 'contactorCoil', 'relayCoil']);

/** Darf ein einzelner Kontakt der Klasse `half` einen Wechsler der Klasse `changeover` halb nutzen? */
const halfFits = (half: ContactClass | null, changeover: ContactClass | null): boolean =>
  (half === 'standard' && changeover === 'standard') ||
  ((half === 'onDelay' || half === 'offDelay') && changeover === 'timed');

/**
 * Beste Stufe, auf der ein Pol des Vorrats den gezeichneten vertreten kann, sonst `null`. Die Zahl der Anschlüsse
 * prüft `StockPool`, weil ein Schaltzeichen ohne Kontakte auch eine ganze Funktion mit mehreren Polen zeigen kann.
 */
export function matchLevel(drawn: PoleFeatures, stock: PoleFeatures): FunctionMatchLevel | null {
  if (drawn.contactKind === null || stock.contactKind === null) {
    if (drawn.contactKind !== stock.contactKind) return null;
    if (drawn.kind === stock.kind) return 'exact';
    return CoilKinds.has(drawn.kind) && CoilKinds.has(stock.kind) ? 'equivalent' : null;
  }
  if (drawn.circuit !== stock.circuit) return null;
  if (drawn.contactKind === stock.contactKind) {
    if (drawn.contactClass !== stock.contactClass) return null;
    return drawn.kind === stock.kind ? 'exact' : 'equivalent';
  }
  return stock.contactKind === 'CO' && halfFits(drawn.contactClass, stock.contactClass)
    ? 'changeoverHalf'
    : null;
}

const keyCache = new WeakMap<readonly string[], string>();

/** Gleicher Text = gleiche Namen ohne Rücksicht auf die Reihenfolge. */
export function nameSetKey(names: readonly string[]): string {
  let key = keyCache.get(names);
  if (key === undefined) {
    const [a, b] = names;
    if (names.length === 2 && a !== undefined && b !== undefined) {
      key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
    } else {
      key = [...names].sort().join('\u0000');
    }
    keyCache.set(names, key);
  }
  return key;
}

export function sameNames(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  if (a.length === 2) return (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);
  return nameSetKey(a) === nameSetKey(b);
}
