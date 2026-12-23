import { type CheckContext, type Finding, objectTarget } from './context';

/**
 * `norm.textHeight` (M10): Freier Text oder Maßtext kleiner als die eingestellte Mindestschrifthöhe.
 * Quelle: IEC 61082-1 (Lesbarkeit). Der Standardwert 2,5 mm ist eine Annahme des Programms.
 */
export function checkNormTextHeight(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  const min = ctx.minTextHeight;
  for (const page of ctx.checkedPages) {
    for (const o of ctx.objectsOnPage(page.id)) {
      const height =
        o.kind === 'text' ? o.height : o.kind === 'dimension' ? o.textHeight : undefined;
      if (height === undefined || height >= min) continue;
      // Höhen in mm mit Dezimalpunkt.
      out.push({
        params: { number: height / 100, numbers: min / 100 },
        targets: [objectTarget(o)],
        pageIds: [page.id],
      });
    }
  }
  return out;
}
