import type { ArticleFunction } from '../contracts/articleFunctions';
import type {
  NameFromStock,
  StockNamingRequest,
  StockNamingResult,
} from '../contracts/deviceFunctions';
import type { SymbolDefinition } from '../contracts/symbol';
import { placesOf, poleLayout, poleNames, type LayoutPole } from './drawn';
import { occupyByNames } from './occupancy';
import {
  FittingPasses,
  MismatchPasses,
  StockPool,
  groupUnits,
  splitShared,
  type Slot,
} from './pool';
import { stockOfFunction } from './stock';

/** Namen aus dem Vorrat für ein Schaltzeichen, das neu an sein Gerät kommt (ADR 0087). */

const TwoDigits = /^[1-9][0-9]$/;
const OneDigit = /^[1-9]$/;

/**
 * Gilt der Name als von Hand gesetzt? Ja, wenn er nicht zum Muster des Symbols passt: bei zweistelligen Vorgaben andere
 * Funktionsziffern oder verschiedene Ordnungsziffern, bei einstelligen Paaren kein Paar (2n−1)/(2n), sonst jede
 * Abweichung von der Vorgabe. Dasselbe Muster wie in `NumberContacts` (ADR 0081).
 */
export function isCustomName(names: readonly string[], defaults: readonly string[]): boolean {
  if (names.every((n, i) => n === defaults[i])) return false;
  if (defaults.every((d) => TwoDigits.test(d))) {
    const ordinal = names[0]?.charAt(0) ?? '';
    return !names.every(
      (n, i) => TwoDigits.test(n) && n.startsWith(ordinal) && n[1] === defaults[i]?.[1],
    );
  }
  if (defaults.length === 2 && defaults.every((d) => OneDigit.test(d))) {
    const [a, b] = names.map(Number);
    return !(
      a !== undefined &&
      b !== undefined &&
      names.every((n, i) => OneDigit.test(n) && Number(n) % 2 === Number(defaults[i]) % 2) &&
      Math.ceil(a / 2) === Math.ceil(b / 2)
    );
  }
  return true;
}

/** Namen eines passenden Pols, richtig herum oder vertauscht. */
const OwnPasses = [...FittingPasses, 'misplaced'] as const;

interface NamedPole extends LayoutPole {
  readonly defaults: readonly string[];
  /** Hat die Instanz für diesen Pol eigene Einträge mitgebracht? */
  readonly brought: boolean;
}

/**
 * Mitgebracht ist ein Name nur, wenn er in `connectionNames` steht. `numberNewContacts` trägt deshalb bei vorhandenen
 * Darstellungen alle wirksamen Namen ein; beim Platzieren bleibt die Liste leer, und es gilt die Reihenfolge des
 * Vorrats statt der Vorgabe des Symbols.
 */
export const nameFromStock: NameFromStock = (request) => {
  const { uncertain, ...result } = nameSymbol(request);
  return uncertain ? { ...result, uncertain } : result;
};

/** Namen eines Schaltzeichens; `uncertain`: Anschlüsse nur der Reihe nach zugeordnet. */
export interface FunctionNamesPreview {
  readonly connectionNames: Readonly<Record<string, string>>;
  readonly uncertain: boolean;
}

/**
 * Welche Namen bekäme dieses Schaltzeichen von der Funktion? Für die Vorschau im Artikeleditor; dieselbe Rechnung wie
 * beim Setzen. `poleIndices`: Pole der Funktion, die das Schaltzeichen zeigt.
 */
export function previewFunctionNames(
  definition: SymbolDefinition,
  fn: ArticleFunction,
  poleIndices: readonly number[] = fn.poles.map((_, i) => i),
): FunctionNamesPreview {
  const stock = stockOfFunction(fn);
  const { connectionNames, uncertain } = nameSymbol({
    definition,
    connectionNames: {},
    stock,
    occupied: [],
    preferred: poleIndices.flatMap((i) => stock.poles[i]?.key ?? []),
  });
  return { connectionNames, uncertain };
}

function nameSymbol({
  definition,
  connectionNames,
  stock,
  occupied,
  preferred,
}: StockNamingRequest): Omit<StockNamingResult, 'uncertain'> & { readonly uncertain: boolean } {
  const poles = poleLayout(definition).map((p): NamedPole => ({
    ...p,
    defaults: p.names,
    names: poleNames(p, connectionNames),
    brought: p.connectionIds.some((id) => connectionNames[id] !== undefined),
  }));
  const own: ReadonlySet<object> = new Set(poles);
  const places = placesOf(definition);
  const pool = new StockPool(stock.poles, (p) => (own.has(p) ? places : undefined));
  const all = new StockPool(stock.poles);
  let uncertain = false;
  occupyByNames(pool, occupied);
  const present = new Set(occupied.flatMap((d) => d.names));

  const taken: (string | null)[] = poles.map(() => null);
  const result = new Map(Object.entries(connectionNames));
  const { shared, rest } = splitShared(poles, () => '');
  let open = groupUnits(rest, () => '');

  /**
   * Von Hand benannt? Pole, die so heißen wie ein passender Pol dieses Vorrats (11/14 am Wechsler 11/12/14, NO1/COM1,
   * Leuchte 3/4), haben ihren Namen von dort. Eine Kopie braucht dann den nächsten freien und nicht denselben noch einmal.
   */
  const isByHand = (p: NamedPole): boolean =>
    p.brought &&
    isCustomName(p.names, p.defaults) &&
    OwnPasses.every((pass) => all.findNamed(p, pass) === null);
  const keep = (unit: readonly NamedPole[]): void => {
    for (const p of unit) for (const n of p.names) present.add(n);
  };
  const accept = (unit: readonly NamedPole[], slots: readonly Slot[], rename: boolean): void => {
    unit.forEach((p, i) => {
      const slot = slots[i];
      if (slot === undefined) return;
      pool.take(slot);
      taken[p.poleIndex] = pool.poles[slot.indices[0] ?? 0]?.key ?? null;
      if (rename && slot.uncertain === true) uncertain = true;
      const names = rename ? slot.names : p.names;
      p.connectionIds.forEach((id, k) => result.set(id, names[k] ?? ''));
      for (const n of names) present.add(n);
    });
  };
  /** Kein Kontakt mehr frei: Hilfskontakte zählen dann ab der Vorgabe des Symbols statt ab einem vergebenen Namen. */
  const forget = (unit: readonly NamedPole[]): void => {
    for (const p of unit) {
      if (p.circuit !== 'auxiliary' || !p.brought || !isCustomName(p.names, p.defaults)) continue;
      for (const id of p.connectionIds) result.delete(id);
    }
  };
  /** Ein Schritt über alle offenen Einheiten; erledigte fallen weg. */
  const step = (handle: (unit: readonly NamedPole[]) => boolean): void => {
    open = open.filter((unit) => !handle(unit));
  };

  // Kontakte mit gemeinsamem Anschluss: ganz oder gar nicht, sonst hieße der Anschluss je Pol anders.
  let sharedLeft = false;
  for (const group of shared) {
    const wanted = preferred !== undefined && preferred.length > 0;
    const named =
      wanted || !group.some((p) => p.brought)
        ? null
        : FittingPasses.map((pass) => group.map((p) => pool.findNamed(p, pass))).find((slots) =>
            slots.every((s) => s !== null),
          );
    if (named !== null && named !== undefined) {
      accept(group, named, false);
      continue;
    }
    if (!wanted && group.some(isByHand)) {
      keep(group);
      continue;
    }
    const slots = pool.findShared(group, present, preferred);
    if (slots === null) {
      sharedLeft = true;
      forget(group);
    } else accept(group, slots, true);
  }

  // 1. ausdrücklich gewählte Pole
  if (preferred !== undefined && preferred.length > 0) {
    step((unit) => {
      const slots = pool.findUnitPreferred(unit, preferred);
      if (slots === null) return false;
      accept(unit, slots, true);
      return true;
    });
  }
  // 2. mitgebrachte Namen, auch an vertauschten Anschlüssen: Sie bleiben, die Regelprüfung meldet sie
  for (const pass of OwnPasses) {
    step((unit) => {
      if (!unit.some((p) => p.brought)) return false;
      const slots = pool.findUnitNamed(unit, pass);
      if (slots === null) return false;
      accept(unit, slots, false);
      return true;
    });
  }
  // 3. Namen von Hand
  step((unit) => {
    if (!unit.some(isByHand)) return false;
    keep(unit);
    // Trägt er den Namen eines Pols anderer Art, ist dieser Pol belegt, auch für die nächsten im selben Schritt.
    for (const pass of MismatchPasses) {
      const slots = pool.findUnitNamed(unit, pass);
      if (slots === null) continue;
      for (const s of slots) pool.take(s);
      break;
    }
    return true;
  });
  // 4. nächster freier Pol
  step((unit) => {
    const slots = pool.findUnitFree(unit, present);
    if (slots === null) return false;
    accept(unit, slots, true);
    return true;
  });

  open.forEach(forget);

  for (const c of definition.connections) {
    if (result.get(c.id) === c.defaultName) result.delete(c.id);
  }
  return {
    connectionNames: Object.fromEntries(result),
    taken,
    exhausted: sharedLeft || open.length > 0,
    uncertain,
  };
}
