import type { ArticleSwapRow, DrawnPole, StockPole } from '../contracts/deviceFunctions';
import { nameSetKey } from './match';
import { FittingPasses, StockPool, drawnUnits, type Slot } from './pool';

/**
 * Was mit den Namen gezeichneter Pole an einem neuen Vorrat geschieht (ADR 0089). Zuerst alle, deren Name dort zu einem
 * passenden Pol gehört, dann die übrigen in Zeichenreihenfolge; sonst nähme ein früher gezeichneter Kontakt einem
 * späteren seinen Namen. Mehrpolige Hauptkontakte bleiben in einer Funktion.
 */
export function planNames(
  drawn: readonly DrawnPole[],
  poles: readonly StockPole[],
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
  let open: DrawnPole[][] = drawnUnits(drawn);
  for (const pass of FittingPasses) {
    open = open.filter((unit) => {
      const slots = pool.findUnitNamed(unit, pass);
      if (slots !== null) accept(unit, slots);
      return slots === null;
    });
  }
  for (const unit of open) {
    const slots = pool.findUnitFree(unit, present);
    if (slots !== null) accept(unit, slots);
  }
  const rows = drawn.map((d): ArticleSwapRow => {
    const slot = slotOf.get(d);
    if (slot === undefined) return { drawn: d, action: 'uncovered', toNames: null };
    return nameSetKey(slot.names) === nameSetKey(d.names)
      ? { drawn: d, action: 'kept', toNames: null }
      : { drawn: d, action: 'renamed', toNames: slot.names };
  });
  return { rows, free: pool.free() };
}
