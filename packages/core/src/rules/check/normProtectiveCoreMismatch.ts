import { type CheckContext, type Finding, objectTarget } from './context';
import { cableDesignationOfCore } from './cableCommon';
import { allPotentialTypes, checkedWires, hasProtectivePin, potentialTypes } from './netFacts';

/**
 * `norm.protectiveCoreMismatch` (M10): Schutzleiterader führt ein Netz ohne PE/PEN, oder ein reines PE-Netz
 * läuft über eine andere Ader. Quelle: IEC 60204-1, IEC 60445. Schirmadern dürfen an PE liegen. Netze ohne
 * Potenzial und Netze an einem erkennbaren Schutzleiteranschluss melden auf der Schutzleiterader nichts.
 */
export function checkNormProtectiveCoreMismatch(ctx: CheckContext): Finding[] {
  if (ctx.state.cableCores.size === 0) return [];
  const out: Finding[] = [];
  for (const w of checkedWires(ctx)) {
    if (w.cableCoreId === undefined) continue;
    const core = ctx.state.cableCores.get(w.cableCoreId);
    const net = ctx.connectivity.netOfObject(w.id);
    if (core === undefined || net === undefined || core.role === 'shield') continue;
    let wrong: boolean;
    if (core.role === 'protectiveEarth') {
      const types = allPotentialTypes(ctx, net);
      wrong =
        types.size > 0 && !types.has('PE') && !types.has('PEN') && !hasProtectivePin(ctx, net);
    } else {
      const types = potentialTypes(ctx, net.potentialIds);
      wrong = types.size === 1 && types.has('PE');
    }
    if (!wrong) continue;
    out.push({
      params: {
        device: cableDesignationOfCore(ctx, core),
        name: core.designation,
        net: net.name,
      },
      targets: [objectTarget(w)],
      pageIds: [w.pageId],
    });
  }
  return out;
}
