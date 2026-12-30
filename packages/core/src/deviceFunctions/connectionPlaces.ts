import type { FunctionKind } from '../contracts/device';
import type { SymbolDefinition } from '../contracts/symbol';
import { resolvePotentialPaths } from '../rules/connectivityRules';
import { nameSetKey } from './match';

/**
 * Welcher Name an welchen Anschluss gehört (ADR 0086, Nachtrag zum Review). Einzige Stelle dafür: Vergabe, Ziehen,
 * Vorschau im Artikeleditor, Belegung und Tausch rechnen alle hiermit.
 */

/** Anschlüsse eines Schaltzeichens ohne Kontakte. */
export interface SymbolPlaces {
  /** Vorgaben des Schaltzeichens, parallel zu den Anschlüssen. */
  readonly names: readonly string[];
  /**
   * Gleichwertige Pole: Ihre beiden Seiten und die Pole untereinander darf man vertauschen, ohne dass sich etwas ändert
   * (Spule, Sicherung mit drei Polen).
   */
  readonly pairs: readonly (readonly [number, number])[];
}

/** Bezeichnungen, die für sich etwas bedeuten: Pluspol, Anode, Außenleiter. Ziffern und Buchstaben mit Ziffer nicht. */
const Polar = /^(?:[+-]|[AK]|L|N|PE)$/;

/** Zwei Anschlüsse, bei denen die Seite zählt, auch wenn ihre Namen nichts Besonderes sagen (Drehrichtung, Ausgang). */
const DirectedKinds: ReadonlySet<FunctionKind> = new Set<FunctionKind>([
  'motor',
  'generator',
  'photoelectricSensor',
  'proximitySensor',
  'analogSensor',
]);

export function symbolPlaces(definition: SymbolDefinition): SymbolPlaces {
  const { connections } = definition;
  const names = connections.map((c) => c.defaultName);
  const index = new Map(connections.map((c, i) => [c.id, i]));
  const all: (readonly [number, number])[] =
    names.length === 2
      ? [[0, 1]]
      : resolvePotentialPaths(definition).map(
          ([a, b]) => [index.get(a) ?? -1, index.get(b) ?? -1] as const,
        );
  const ends = all.flat();
  // Pole mit gemeinsamem Anschluss (Wahlschalter) sind nicht gleichwertig: Eingang und Ausgang tauschen nie.
  const equal = !DirectedKinds.has(definition.functionKind) && new Set(ends).size === ends.length;
  return {
    names,
    pairs: equal ? all.filter((p) => !p.some((i) => Polar.test(names[i] ?? ''))) : [],
  };
}

export interface PlacedNames {
  /** Namen parallel zu den Anschlüssen. */
  readonly names: readonly string[];
  /** Mehrere Namen ohne Gegenstück wurden nur der Reihe nach zugeordnet. */
  readonly uncertain: boolean;
}

/**
 * Verteilt die Namen des Artikels auf die Anschlüsse: zuerst an den Anschluss, der im Schaltzeichen gleich heißt, dann
 * an den, der auf dem Blatt gleich heißt, den Rest der Reihe nach. `current` und `wanted` sind gleich lang.
 * `renamed`: so wurden die Namen an einer anderen Darstellung derselben Funktion ersetzt; das geht vor der Reihe.
 */
export function placeNames(
  wanted: readonly string[],
  current: readonly string[],
  symbol: SymbolPlaces | undefined,
  renamed?: ReadonlyMap<string, string>,
): PlacedNames {
  const left = new Set(wanted);
  const out: (string | undefined)[] = current.map(() => undefined);
  for (const reference of symbol === undefined ? [current] : [symbol.names, current]) {
    reference.forEach((name, i) => {
      if (out[i] === undefined && left.delete(name)) out[i] = name;
    });
  }
  const open = left.size;
  if (renamed !== undefined) {
    current.forEach((name, i) => {
      const next = renamed.get(name);
      if (out[i] === undefined && next !== undefined && left.delete(next)) out[i] = next;
    });
  }
  const rest = [...left];
  const names = out.map((name) => name ?? rest.shift() ?? '');
  const simple =
    current.length === 2 && (symbol ?? { pairs: [] }).pairs.length > 0 && !wanted.some(isPolar);
  return { names, uncertain: open > 1 && !simple };
}

const isPolar = (name: string): boolean => Polar.test(name);

/**
 * Stehen die Namen an vertauschten Anschlüssen? Beide Listen enthalten dieselben Namen. Beleg ist nur, was das
 * Schaltzeichen selbst so nennt; ohne Auskunft über das Schaltzeichen gilt jede Lage als richtig.
 */
export function isMisplaced(
  current: readonly string[],
  wanted: readonly string[],
  symbol: SymbolPlaces | undefined,
): boolean {
  if (symbol === undefined || current.every((n, i) => n === symbol.names[i])) return false;
  const { names } = placeNames(wanted, current, symbol);
  const inPair = new Set(symbol.pairs.flat());
  if (names.some((n, i) => n !== current[i] && !inPair.has(i))) return true;
  const poleOf = (list: readonly string[], [i, j]: readonly [number, number]): string =>
    nameSetKey([list[i] ?? '', list[j] ?? '']);
  const expected = new Set(symbol.pairs.map((p) => poleOf(names, p)));
  return symbol.pairs.some((p) => !expected.has(poleOf(current, p)));
}

const ChangeoverDigits: readonly string[] = ['124', '568'];

/**
 * Übliche Reihenfolge [gemeinsam, Öffner, Schließer], wenn die Funktionsziffern sie belegen: gleiche Ordnungsziffer,
 * dahinter 1/2/4 oder 5/6/8. Sonst `null` (COM/NC/NO, eigene Namen): Dann gilt, was am Artikel steht.
 */
export function changeoverByDigits(names: readonly string[]): readonly string[] | null {
  const [first = ''] = names;
  const ordinal = first.slice(0, -1);
  if (names.length !== 3 || !/^\d+$/.test(ordinal)) return null;
  if (!names.every((n) => n.slice(0, -1) === ordinal)) return null;
  const sorted = [...names].sort();
  return ChangeoverDigits.includes(sorted.map((n) => n.slice(-1)).join('')) ? sorted : null;
}
