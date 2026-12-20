import type { SymbolInstanceObject } from '../../contracts/device';
import { resolveContactPoles } from '../contactPoles';
import { type CheckContext, type Finding, devicePageIds, objectTarget } from './context';

/**
 * `device.secondaryWithoutMain` (M4, ADR 0026): Betriebsmittel mit mindestens einer Nebendarstellung,
 * die Kontaktpole hat (`resolveContactPoles`), aber ohne Hauptdarstellung. Solche Kontakte zeigen keinen
 * Querverweis, weil die Spule bzw. das Hauptsymbol fehlt (IEC 81346: alle Darstellungen eines
 * Betriebsmittels gehören zu einem Objekt; IEC 61082 verlangt den Verweis zwischen getrennt
 * dargestellten Teilen). Eingestuft als Hinweis: Die fehlende Hauptdarstellung kann gewollt sein
 * (z. B. noch nicht gezeichnet).
 *
 * Nebendarstellungen ohne Pole (z. B. Leuchte eines Leuchtdrucktasters) lösen allein nichts aus.
 * Ziele: alle Nebendarstellungen (Seitenbaum, y, x, ID); das erste ist das Sprungziel.
 */
export function checkDeviceSecondaryWithoutMain(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const d of ctx.state.devices.values()) {
    const secondaries: SymbolInstanceObject[] = [];
    let hasMain = false;
    let hasPoles = false;
    for (const id of ctx.state.getDeviceObjectIds(d.id)) {
      const o = ctx.state.pageObjects.get(id);
      if (o?.kind !== 'symbol') continue;
      if (o.role === 'main') {
        hasMain = true;
        break;
      }
      secondaries.push(o);
      if (!hasPoles) {
        const definition = ctx.state.projectSymbols.get(o.symbolId)?.definition;
        hasPoles = definition !== undefined && resolveContactPoles(definition).length > 0;
      }
    }
    if (hasMain || !hasPoles) continue;
    secondaries.sort(
      (a, b) =>
        ctx.pageIndex(a.pageId) - ctx.pageIndex(b.pageId) ||
        a.position.y - b.position.y ||
        a.position.x - b.position.x ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    out.push({
      params: {
        device: ctx.deviceDesignation(d),
        description: d.description,
        count: secondaries.length,
      },
      targets: secondaries.map((o) => objectTarget(o)),
      pageIds: devicePageIds(ctx, d.id),
    });
  }
  return out;
}
