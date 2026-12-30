import type { ArticleSwapRow, DrawnPole, StockPole } from '../contracts/deviceFunctions';
import { isMisplaced, placeNames } from './connectionPlaces';
import { nameSetKey, sameNames } from './match';
import {
  FittingPasses,
  StockPool,
  drawnUnits,
  largestFirst,
  splitShared,
  type PlacesLookup,
  type Slot,
} from './pool';

/**
 * Weitere Darstellungen derselben Funktion ohne Kontakt (Spule auf einer duplizierten Seite): gleiche Art, gleiche
 * Namen; Wert = die erste. Sie fordern keinen zweiten Artikel. Beim Tausch bekommen sie eine eigene Funktion, wenn eine
 * frei ist (Sicherungsgruppe, Signalsäule), sonst dieselben Namen wie die erste. Kontakte zählen dagegen jedes Mal, weil in älteren
 * Projekten jeder Schließer 13/14 heißt.
 */
export function repeatedDevices(drawn: readonly DrawnPole[]): ReadonlyMap<DrawnPole, DrawnPole> {
  const first = new Map<string, DrawnPole>();
  const out = new Map<DrawnPole, DrawnPole>();
  for (const d of drawn) {
    if (d.contactKind !== null) continue;
    const key = `${d.kind}\u0000${nameSetKey(d.names)}`;
    const known = first.get(key);
    if (known === undefined) first.set(key, d);
    else out.set(d, known);
  }
  return out;
}

/**
 * Welche Darstellung steht für alle gleichen ohne Kontakt? Die erste, deren Namen richtig herum stehen, sonst die erste.
 */
function representatives(
  drawn: readonly DrawnPole[],
  places: PlacesLookup | undefined,
): (d: DrawnPole) => DrawnPole {
  const repeated = repeatedDevices(drawn);
  const firstOf = (d: DrawnPole): DrawnPole => repeated.get(d) ?? d;
  const chosen = new Map<DrawnPole, DrawnPole>();
  if (repeated.size > 0) {
    for (const d of drawn) {
      const first = firstOf(d);
      if (d.contactKind !== null || chosen.has(first)) continue;
      if (!isMisplaced(d.names, d.names, places?.(d))) chosen.set(first, d);
    }
  }
  return (d) => chosen.get(firstOf(d)) ?? firstOf(d);
}

export interface NamePlan {
  readonly rows: readonly ArticleSwapRow[];
  readonly free: readonly StockPole[];
}

/** So oft wird höchstens neu gerechnet, um Namen nicht abgedeckter Kontakte zu meiden. */
const MaxRounds = 4;

/**
 * Was mit den Namen gezeichneter Pole an einem neuen Vorrat geschieht (ADR 0089). Zuerst alle, deren Name dort zu einem
 * passenden Pol gehört, dann die übrigen in Zeichenreihenfolge; sonst nähme ein früher gezeichneter Kontakt einem
 * späteren seinen Namen. Mehrpolige Hauptkontakte bleiben in einer Funktion, Kontakte mit gemeinsamem Anschluss
 * bekommen zusammen Namen oder keine. Namen nicht abgedeckter Kontakte bleiben auf dem Blatt und werden deshalb
 * gemieden, solange ein anderer Pol derselben Stufe frei ist.
 */
export function planNames(
  drawn: readonly DrawnPole[],
  poles: readonly StockPole[],
  places?: PlacesLookup,
): NamePlan {
  const avoid = new Set<string>();
  for (let round = 1; ; round++) {
    const plan = planOnce(drawn, poles, avoid, places);
    const before = avoid.size;
    for (const { action, drawn: d } of plan.rows) {
      if (action === 'uncovered') for (const n of d.names) if (n !== '') avoid.add(n);
    }
    if (avoid.size === before || round === MaxRounds) return plan;
  }
}

function planOnce(
  drawn: readonly DrawnPole[],
  poles: readonly StockPole[],
  avoid: ReadonlySet<string>,
  places: PlacesLookup | undefined,
): NamePlan {
  const pool = new StockPool(poles, places);
  const slotOf = new Map<DrawnPole, Slot>();
  const moved = new Set<DrawnPole>();
  const present = new Set(avoid);
  const accept = (unit: readonly DrawnPole[], slots: readonly Slot[]): void => {
    unit.forEach((d, i) => {
      const slot = slots[i];
      if (slot === undefined) return;
      pool.take(slot);
      slotOf.set(d, slot);
      for (const n of slot.names) present.add(n);
    });
  };
  const { shared, rest } = splitShared(drawn, (d) => d.objectId);
  const inGroup = new Set(shared.flat());
  const groupOf = representatives(drawn, places);
  const isRepeat = ([d]: readonly DrawnPole[]): boolean => d !== undefined && groupOf(d) !== d;

  /** Zuerst, was schon so heißt, dann die übrigen in ihrer Reihenfolge. */
  const assign = (groups: readonly DrawnPole[][], units: readonly DrawnPole[][]): void => {
    let openGroups = [...groups];
    for (const pass of FittingPasses) {
      openGroups = openGroups.filter((group) => {
        const slots = group.map((d) => pool.findNamed(d, pass));
        if (!slots.every((s) => s !== null)) return true;
        accept(group, slots);
        return false;
      });
    }
    let open = [...units];
    // `misplaced`: richtiger Pol, aber vertauschte Anschlüsse. Er behält den Pol und bekommt die Namen richtig herum.
    for (const pass of [...FittingPasses, 'misplaced'] as const) {
      open = open.filter((unit) => {
        const slots = pool.findUnitNamed(unit, pass);
        if (slots === null) return true;
        accept(unit, slots);
        if (pass === 'misplaced') for (const d of unit) moved.add(d);
        return false;
      });
    }
    for (const group of openGroups) {
      const slots = pool.findShared(group, present);
      if (slots !== null) accept(group, slots);
    }
    for (const unit of open) {
      const slots =
        unit.length > 1 ? pool.findUnitSmallest(unit, present) : pool.findUnitFree(unit, present);
      if (slots !== null) accept(unit, slots);
    }
  };
  const units = largestFirst(drawnUnits(rest));
  assign(
    shared,
    units.filter((u) => !isRepeat(u)),
  );
  // Weitere Darstellungen zuletzt: Sie bekommen eine eigene Funktion nur, wenn kein anderes Teil sie braucht.
  assign([], units.filter(isRepeat));

  const rowOf = (d: DrawnPole): ArticleSwapRow => {
    const slot = slotOf.get(d);
    if (slot === undefined) return { drawn: d, action: 'uncovered', toNames: null };
    // Bei gemeinsamem Anschluss zählt auch, welcher Name wo steht: Der andere Pol übernimmt ihn.
    const same = inGroup.has(d)
      ? slot.names.every((n, i) => n === d.names[i])
      : !moved.has(d) && sameNames(slot.names, d.names);
    if (same) return { drawn: d, action: 'kept', toNames: null };
    const row: ArticleSwapRow = { drawn: d, action: 'renamed', toNames: slot.names };
    return slot.uncertain === true ? { ...row, uncertain: true } : row;
  };
  /** Zweite Darstellung: jeder Name wird so ersetzt wie an der ersten, auch wenn die Anschlüsse anders liegen. */
  const repeatOf = (d: DrawnPole, first: DrawnPole): ArticleSwapRow => {
    const slot = slotOf.get(first);
    if (slot === undefined) return { drawn: d, action: 'uncovered', toNames: null };
    const symbol = places?.(d);
    if (sameNames(slot.names, d.names)) {
      return isMisplaced(d.names, slot.names, symbol)
        ? { drawn: d, action: 'renamed', toNames: placeNames(slot.names, d.names, symbol).names }
        : { drawn: d, action: 'kept', toNames: null };
    }
    const { names, uncertain } = placeNames(
      slot.names,
      d.names,
      symbol,
      new Map(first.names.map((n, i) => [n, slot.names[i] ?? n])),
    );
    const row: ArticleSwapRow = { drawn: d, action: 'renamed', toNames: names };
    return uncertain ? { ...row, uncertain: true } : row;
  };
  const rows = drawn.map((d) => {
    const first = groupOf(d);
    return first === d || slotOf.has(d) ? rowOf(d) : repeatOf(d, first);
  });
  return { rows, free: pool.free() };
}
