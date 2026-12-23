import { type CheckContext, type Finding, objectTarget } from './context';
import { allPotentialTypes, potentialTypes } from './netFacts';

/**
 * `norm.protectiveTerminalMismatch` (M10): PE-Netz an einer Klemme ohne Schutzleiterfunktion, oder Außenleiter,
 * N bzw. Gleichspannung an einer Schutzleiterklemme. Quelle: IEC 60204-1.
 *
 * Nur für zugeordnete Klemmen mit Klemmentyp und genau einer Ebene: Bei Mehrstockklemmen sagt der Typ nichts
 * über die einzelne Ebene.
 */
export function checkNormProtectiveTerminalMismatch(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const page of ctx.checkedPages) {
    for (const o of ctx.objectsOnPage(page.id)) {
      if (o.kind !== 'symbol' || o.stripAssignments === undefined) continue;
      for (const [connectionId, ref] of Object.entries(o.stripAssignments)) {
        const entry = ctx.state.stripEntries.get(ref.entryId);
        if (entry?.kind !== 'terminal' || entry.terminalTypeId === null) continue;
        const type = ctx.state.terminalTypes.get(entry.terminalTypeId);
        const net = ctx.connectivity.netOfPin(o.id, connectionId);
        if (type?.levelCount !== 1 || net === undefined) continue;
        let wrong: boolean;
        if (type.functionKind === 'terminalPE') {
          const types = allPotentialTypes(ctx, net);
          wrong =
            !types.has('PE') &&
            !types.has('PEN') &&
            (['L', 'N', 'DCPlus', 'DCMinus'] as const).some((t) => types.has(t));
          // Die Klemme selbst zählt nicht als Beleg für ein Schutzleiternetz.
        } else {
          const types = potentialTypes(ctx, net.potentialIds);
          wrong = types.size === 1 && types.has('PE');
        }
        if (!wrong) continue;
        const strip = ctx.state.terminalStrips.get(entry.stripId);
        const device = strip === undefined ? undefined : ctx.state.devices.get(strip.deviceId);
        const point = ctx.pinPosition(o, connectionId);
        out.push({
          params: {
            device: device === undefined ? '' : ctx.deviceDesignation(device),
            name: entry.name,
            net: net.name,
          },
          targets: [objectTarget(o, { connectionId, ...(point === undefined ? {} : { point }) })],
          pageIds: [o.pageId],
        });
        break;
      }
    }
  }
  return out;
}
