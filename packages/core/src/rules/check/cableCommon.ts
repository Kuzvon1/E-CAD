import type { CableCore } from '../../contracts/cables';
import type { EntityId } from '../../contracts/document';
import type { RuleTarget } from '../../contracts/ruleCheck';
import type { WireObject } from '../../contracts/wiring';
import { type CheckContext, objectTarget } from './context';

/** Kennzeichen des Kabels einer Ader (vollständig) oder `''`, wenn Kabel/Betriebsmittel fehlen. */
export function cableDesignationOfCore(ctx: CheckContext, core: CableCore): string {
  const cable = ctx.state.cables.get(core.cableId);
  const device = cable === undefined ? undefined : ctx.state.devices.get(cable.deviceId);
  return device === undefined ? '' : ctx.deviceDesignation(device);
}

/** Ader als Text für Meldungen: `=A1+S1-W2 1`. */
export function formatCore(ctx: CheckContext, core: CableCore): string {
  const cable = cableDesignationOfCore(ctx, core);
  return cable === '' ? core.designation : `${cable} ${core.designation}`;
}

/** Leitungen (vorhandene) nach (Seitenbaum, ID). */
export function sortedWires(ctx: CheckContext, ids: Iterable<EntityId>): WireObject[] {
  const out: WireObject[] = [];
  for (const id of ids) {
    const w = ctx.state.pageObjects.get(id);
    if (w?.kind === 'wire') out.push(w);
  }
  return out.sort(
    (a, b) =>
      ctx.pageIndex(a.pageId) - ctx.pageIndex(b.pageId) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

export const wireTargets = (wires: readonly WireObject[]): RuleTarget[] =>
  wires.map((w) => objectTarget(w));

/** Seiten der Leitungen ohne Doppelte (Reihenfolge der Leitungen). */
export function wirePageIds(wires: readonly WireObject[]): EntityId[] {
  const out: EntityId[] = [];
  for (const w of wires) if (!out.includes(w.pageId)) out.push(w.pageId);
  return out;
}
