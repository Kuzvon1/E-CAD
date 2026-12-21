import type { EntityId } from '../../contracts/document';
import { type CheckContext, type Finding } from './context';
import { deviceTargetFields, warningsOf } from './articleCommon';

/**
 * `article.accessoryMissing` (M6, ADR 0035): Ein verwendeter Artikel nennt Zubehör, das unter den
 * Projektartikeln nicht vorhanden ist; die Stückliste enthält es dann nicht. Warnung: die Stückliste ist
 * sicher unvollständig, ob das Zubehör tatsächlich gebraucht wird, entscheidet der Anwender.
 *
 * Ein Befund je Betriebsmittel (Schlüssel stabil); Parameter `device`, `count`, `name` (`Artikel → Zubehör`,
 * kommagetrennt, in der Reihenfolge der Auflösung).
 */
export function checkArticleAccessoryMissing(ctx: CheckContext): Finding[] {
  const byDevice = new Map<EntityId, string[]>();
  for (const w of warningsOf(ctx, 'accessoryMissing')) {
    if (typeof w.deviceId !== 'string') continue;
    const list = byDevice.get(w.deviceId) ?? [];
    list.push(`${String(w.params['article'] ?? '')} → ${String(w.params['accessory'] ?? '')}`);
    byDevice.set(w.deviceId, list);
  }
  const out: Finding[] = [];
  for (const [deviceId, names] of byDevice) {
    const device = ctx.state.devices.get(deviceId);
    if (device === undefined) continue;
    out.push({
      params: {
        device: ctx.deviceDesignation(device),
        count: names.length,
        name: names.join(', '),
      },
      ...deviceTargetFields(ctx, device.id),
    });
  }
  return out;
}
