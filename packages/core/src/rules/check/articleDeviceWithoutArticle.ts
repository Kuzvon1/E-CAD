import { type CheckContext, type Finding } from './context';
import { deviceTargetFields, warningsOf } from './articleCommon';

/**
 * `article.deviceWithoutArticle` (M6, ADR 0035): Betriebsmittel ohne wirksamen Artikel. Nur aktiv, wenn die
 * Projekteinstellung `warnDevicesWithoutArticle` gesetzt ist; Leisten- und Kabel-Devices nimmt die Auflösung
 * aus. Hinweis (`info`): die Stückliste ist unvollständig, der Schaltplan ist davon nicht betroffen.
 * Parameter `device` (Kennzeichen).
 */
export function checkArticleDeviceWithoutArticle(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const w of warningsOf(ctx, 'deviceWithoutArticle')) {
    const device = typeof w.deviceId === 'string' ? ctx.state.devices.get(w.deviceId) : undefined;
    if (device === undefined) continue;
    out.push({
      params: { device: ctx.deviceDesignation(device) },
      ...deviceTargetFields(ctx, device.id),
    });
  }
  return out;
}
