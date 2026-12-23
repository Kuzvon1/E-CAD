import { type CheckContext, type Finding, objectTarget } from './context';
import { checkedWires, potentialTypes } from './netFacts';

const greenYellow: ReadonlySet<string> = new Set(['GNYE', 'YEGN']);

/**
 * `norm.protectiveConductorColor` (M10): Leitung im Netz eines PE-Potenzials mit einer anderen eingetragenen
 * Farbe als Grün-Gelb. Quelle: IEC 60204-1, IEC 60445 (Kennzeichnung des Schutzleiters).
 *
 * Gemeldet wird nur, wenn das Netz ausschließlich PE führt und an der Leitung selbst eine Farbe steht. Netze mit
 * PE und zugleich N, DC− oder PEN (Funktionserdung, gebrückter Sternpunkt) und Kurzschlüsse bleiben außen vor.
 */
export function checkNormProtectiveConductorColor(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const w of checkedWires(ctx)) {
    const color = w.attributes.color;
    if (color === null || greenYellow.has(color)) continue;
    const net = ctx.connectivity.netOfObject(w.id);
    if (net === undefined) continue;
    const types = potentialTypes(ctx, net.potentialIds);
    if (types.size !== 1 || !types.has('PE')) continue;
    out.push({
      params: { net: net.name, code: color },
      targets: [objectTarget(w)],
      pageIds: [w.pageId],
    });
  }
  return out;
}
