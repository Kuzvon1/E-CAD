import type { WireObject } from '../../contracts/wiring';
import { createEndpointKeyer } from '../../connections/endpointKey';
import { formatCore, wireTargets } from './cableCommon';
import type { CheckContext, Finding } from './context';

/**
 * `cable.coreConflict` (M5, ADR 0029/0030): Eine abgeleitete Verbindung läuft über Leitungen, die
 * verschiedenen Adern zugeordnet sind (`DerivedConnectionModel.coreConflicts`). Eine durchgehende
 * Verbindung von Anschluss zu Anschluss ist physisch EIN Leiter; wechselt die Ader unterwegs, ist die
 * Zuordnung widersprüchlich (Kabelplan und Verbindungsliste nehmen die erste Ader).
 *
 * Ziele: die Leitungen der Verbindung mit Ader, in Pfadreihenfolge (die erste ist das Sprungziel).
 * Parameter `connection` (`von – nach`, Texte wie im Bericht), `name` (Adern in Pfadreihenfolge, z. B.
 * `=A1+S1-W1 1, =A1+S1-W1 2`), `count` (Anzahl Adern).
 */
export function checkCableCoreConflict(ctx: CheckContext): Finding[] {
  const { state } = ctx;
  if (state.cableCores.size === 0) return [];
  const model = ctx.connections();
  if (model.coreConflicts.length === 0) return [];
  const key = createEndpointKeyer(state);
  const text = (s: string): string => s.replace(/^~+/, '');
  const out: Finding[] = [];
  for (const conflict of model.coreConflicts) {
    const c = model.connections[conflict.connectionIndex];
    if (c === undefined) continue;
    const wires: WireObject[] = [];
    for (const id of c.wireIds) {
      const w = state.pageObjects.get(id);
      if (w?.kind === 'wire' && w.cableCoreId !== undefined) wires.push(w);
    }
    const cores = conflict.coreIds.flatMap((id) => {
      const core = state.cableCores.get(id);
      return core === undefined ? [] : [formatCore(ctx, core)];
    });
    out.push({
      params: {
        connection: `${text(key(c.from))} – ${text(key(c.to))}`,
        name: cores.join(', '),
        count: conflict.coreIds.length,
      },
      targets: wireTargets(wires),
      pageIds: c.pageIds,
    });
  }
  return out;
}
