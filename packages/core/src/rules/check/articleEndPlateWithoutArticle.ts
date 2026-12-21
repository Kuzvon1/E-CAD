import type { EntityId } from '../../contracts/document';
import { type CheckContext, type Finding } from './context';
import { articleUsages, deviceTargetFields } from './articleCommon';

/**
 * `article.endPlateWithoutArticle` (M6, ADR 0035): Endplatten-Eintrag einer Klemmenleiste ohne eigenen und
 * ohne vom Klemmentyp geerbten Artikel (Zweck `endPlate`) – die Endplatte fehlt in der Stückliste. Gilt auch,
 * wenn keine Klemme mit Typ vorangeht (`endPlateWithoutType` der Auflösung).
 *
 * Nur für Leisten, deren übrige Einträge bereits Artikel haben (mindestens eine Verwendung am Eintrag);
 * sonst würde jedes Projekt ohne Artikelzuordnung für jede Endplatte melden. Hinweis (`info`): ob die
 * Endplatte beschafft wird, ist Sache des Anwenders. Ein Befund je Leiste; Parameter `device`, `count`.
 */
export function checkArticleEndPlateWithoutArticle(ctx: CheckContext): Finding[] {
  const { state } = ctx;
  const covered = new Set<EntityId>();
  const documented = new Set<EntityId>();
  for (const u of articleUsages(ctx).usages) {
    if (u.stripEntryId === null) continue;
    covered.add(u.stripEntryId);
    documented.add(u.deviceId);
  }
  const out: Finding[] = [];
  for (const strip of state.terminalStrips.values()) {
    if (!documented.has(strip.deviceId)) continue;
    const device = state.devices.get(strip.deviceId);
    if (device === undefined) continue;
    let count = 0;
    for (const entryId of state.getStripEntryIds(strip.id)) {
      const e = state.stripEntries.get(entryId);
      if (e?.kind === 'accessory' && e.accessory === 'endPlate' && !covered.has(e.id)) count++;
    }
    if (count === 0) continue;
    out.push({
      params: { device: ctx.deviceDesignation(device), count },
      ...deviceTargetFields(ctx, device.id),
    });
  }
  return out;
}
