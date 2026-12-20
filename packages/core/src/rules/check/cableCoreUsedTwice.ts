import type { EntityId } from '../../contracts/document';
import { cableDesignationOfCore, sortedWires, wirePageIds, wireTargets } from './cableCommon';
import type { CheckContext, Finding } from './context';

/**
 * `cable.coreUsedTwice` (M5, ADR 0029/0030): Eine Ader hat zwei Enden und kann deshalb nur EINE Verbindung
 * führen. Gemeldet wird eine Ader, deren Leitungen in zwei oder mehr verschiedenen Leitungskomponenten
 * liegen (Leitungen, die über Knoten und gepaarte Unterbrechungsstellen zusammenhängen, ADR 0030 Schritt 1).
 *
 * WARUM Komponente statt einzelner abgeleiteter Verbindung: Eine Komponente mit mehr als zwei Endpunkten
 * zerfällt nach der Kettenregel in mehrere Verbindungen, deren Pfade sich Leitungen teilen; eine Ader auf
 * einer gemeinsamen Leitung wäre sonst ein Scheinbefund, der nur von der Tiefensuche-Reihenfolge abhängt.
 * Mehrere Leitungen DERSELBEN Verbindung mit derselben Ader sind ausdrücklich erlaubt (ADR 0029).
 *
 * Komponenten werden aus dem Verbindungsmodell gewonnen: Leitungen eines Verbindungspfads bzw. einer
 * hängenden Komponente gehören zusammen. Kreisschließende Leitungen (`meshWireIds`) bleiben außer Betracht.
 *
 * Ziele: alle Leitungen der Ader (Seitenbaum, ID). Parameter `device` (Kabel), `name` (Ader), `count`
 * (Anzahl Komponenten).
 */
export function checkCableCoreUsedTwice(ctx: CheckContext): Finding[] {
  const { state } = ctx;
  if (state.cableCores.size === 0) return [];
  const model = ctx.connections();
  const parent = new Map<EntityId, EntityId>();
  const find = (id: EntityId): EntityId => {
    let root = id;
    for (let p = parent.get(root); p !== undefined && p !== root; p = parent.get(root)) root = p;
    for (let x = id, p = parent.get(x); p !== undefined && p !== root; p = parent.get(x)) {
      parent.set(x, root);
      x = p;
    }
    return root;
  };
  const join = (ids: readonly EntityId[]): void => {
    const first = ids[0];
    if (first === undefined) return;
    if (!parent.has(first)) parent.set(first, first);
    const root = find(first);
    for (const id of ids) {
      if (!parent.has(id)) parent.set(id, id);
      const r = find(id);
      if (r !== root) parent.set(r, root);
    }
  };
  for (const c of model.connections) if (c.kind === 'wire') join(c.wireIds);
  for (const d of model.danglingComponents) join(d);

  const out: Finding[] = [];
  for (const core of state.cableCores.values()) {
    const wireIds = state.getCoreWireIds(core.id);
    if (wireIds.length < 2) continue;
    const roots = new Set<EntityId>();
    for (const id of wireIds) if (parent.has(id)) roots.add(find(id));
    if (roots.size < 2) continue;
    const wires = sortedWires(ctx, wireIds);
    out.push({
      params: {
        device: cableDesignationOfCore(ctx, core),
        name: core.designation,
        count: roots.size,
      },
      targets: wireTargets(wires),
      pageIds: wirePageIds(wires),
    });
  }
  return out;
}
