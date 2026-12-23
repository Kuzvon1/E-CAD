import { type CheckContext, type Finding, objectTarget } from './context';
import { checkedWires, hasProtectivePin, potentialTypes } from './netFacts';

/**
 * `norm.neutralConductorColor` (M10): Leitung im Netz eines N-Potenzials mit anderer Farbe als Blau.
 * Quelle: IEC 60204-1, IEC 60445. Hinweis: Eine Kennzeichnung durch Nummer oder Marke ist ebenfalls üblich,
 * darum zählt nur die an der Leitung selbst eingetragene Farbe.
 */
export function checkNormNeutralConductorColor(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const w of checkedWires(ctx)) {
    const color = w.attributes.color;
    if (color === null || color === 'BU') continue;
    const net = ctx.connectivity.netOfObject(w.id);
    if (net === undefined) continue;
    const types = potentialTypes(ctx, net.potentialIds);
    if (types.size !== 1 || !types.has('N') || hasProtectivePin(ctx, net)) continue;
    out.push({
      params: { net: net.name, code: color },
      targets: [objectTarget(w)],
      pageIds: [w.pageId],
    });
  }
  return out;
}
