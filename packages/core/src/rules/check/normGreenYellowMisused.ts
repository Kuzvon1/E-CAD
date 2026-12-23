import { type CheckContext, type Finding, objectTarget } from './context';
import { allPotentialTypes, checkedWires, hasProtectivePin } from './netFacts';

const greenYellow: ReadonlySet<string> = new Set(['GNYE', 'YEGN']);

/**
 * `norm.greenYellowMisused` (M10): Grün-gelbe Leitung in einem Netz, das ein Potenzial führt, aber weder PE noch
 * PEN. Quelle: IEC 60204-1, IEC 60445 (Grün-Gelb ist dem Schutzleiter vorbehalten).
 *
 * Netze ohne Potenzial und Netze an einem erkennbaren Schutzleiteranschluss bleiben außen vor. Die Farbe einer
 * Schutzleiterader prüft `norm.protectiveCoreMismatch`.
 */
export function checkNormGreenYellowMisused(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const w of checkedWires(ctx)) {
    const core = w.cableCoreId === undefined ? undefined : ctx.state.cableCores.get(w.cableCoreId);
    const color =
      w.attributes.color ?? (core?.role === 'protectiveEarth' ? null : (core?.color ?? null));
    if (color === null || !greenYellow.has(color)) continue;
    const net = ctx.connectivity.netOfObject(w.id);
    if (net === undefined) continue;
    const types = allPotentialTypes(ctx, net);
    if (types.size === 0 || types.has('PE') || types.has('PEN') || hasProtectivePin(ctx, net))
      continue;
    out.push({ params: { net: net.name }, targets: [objectTarget(w)], pageIds: [w.pageId] });
  }
  return out;
}
