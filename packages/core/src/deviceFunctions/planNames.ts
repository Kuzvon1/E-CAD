import type { ArticleSwapRow, DrawnPole, StockPole } from '../contracts/deviceFunctions';
import { sameNames } from './match';
import { FittingPasses, StockPool, drawnUnits, splitShared, type Slot } from './pool';

/**
 * Was mit den Namen gezeichneter Pole an einem neuen Vorrat geschieht (ADR 0089). Zuerst alle, deren Name dort zu einem
 * passenden Pol gehört, dann die übrigen in Zeichenreihenfolge; sonst nähme ein früher gezeichneter Kontakt einem
 * späteren seinen Namen. Mehrpolige Hauptkontakte bleiben in einer Funktion, Kontakte mit gemeinsamem Anschluss
 * bekommen zusammen Namen oder keine.
 */
export function planNames(
  drawn: readonly DrawnPole[],
  poles: readonly StockPole[],
  isPerPath?: (pole: DrawnPole) => boolean,
): { readonly rows: readonly ArticleSwapRow[]; readonly free: readonly StockPole[] } {
  const pool = new StockPool(poles);
  const slotOf = new Map<DrawnPole, Slot>();
  const present = new Set<string>();
  const accept = (unit: readonly DrawnPole[], slots: readonly Slot[]): void => {
    unit.forEach((d, i) => {
      const slot = slots[i];
      if (slot === undefined) return;
      pool.take(slot);
      slotOf.set(d, slot);
      for (const n of slot.names) present.add(n);
    });
  };
  const { shared, rest } = splitShared(drawn, (d) => d.objectId, isPerPath);
  const inGroup = new Set(shared.flat());
  let openShared = shared;
  for (const pass of FittingPasses) {
    openShared = openShared.filter((group) => {
      const slots = group.map((d) => pool.findNamed(d, pass));
      if (!slots.every((s) => s !== null)) return true;
      accept(group, slots);
      return false;
    });
  }
  let open: DrawnPole[][] = drawnUnits(rest);
  for (const pass of FittingPasses) {
    open = open.filter((unit) => {
      const slots = pool.findUnitNamed(unit, pass);
      if (slots !== null) accept(unit, slots);
      return slots === null;
    });
  }
  for (const group of openShared) {
    const slots = pool.findShared(group, present);
    if (slots !== null) accept(group, slots);
  }
  for (const unit of open) {
    const slots = pool.findUnitFree(unit, present);
    if (slots !== null) accept(unit, slots);
  }
  const rows = drawn.map((d): ArticleSwapRow => {
    const slot = slotOf.get(d);
    if (slot === undefined) return { drawn: d, action: 'uncovered', toNames: null };
    // Bei gemeinsamem Anschluss zählt auch, welcher Name wo steht: Der andere Pol übernimmt ihn.
    const same = inGroup.has(d)
      ? slot.names.every((n, i) => n === d.names[i])
      : sameNames(slot.names, d.names);
    return same
      ? { drawn: d, action: 'kept', toNames: null }
      : { drawn: d, action: 'renamed', toNames: slot.names };
  });
  return { rows, free: pool.free() };
}
