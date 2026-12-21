import { type CheckContext, type Finding } from './context';
import { deviceTargetFields, warningsOf } from './articleCommon';

/**
 * `article.cableLengthMissing` (M6, ADR 0035): Ein Kabel hat einen Artikel „nach Kabellänge“ (Meterware),
 * aber keine Länge; die Menge in der Stückliste ist 0. Hinweis (`info`): die Länge ist oft erst spät
 * bekannt. Parameter `device` (Kabelkennzeichen).
 */
export function checkArticleCableLengthMissing(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const w of warningsOf(ctx, 'cableLengthMissing')) {
    const device = typeof w.deviceId === 'string' ? ctx.state.devices.get(w.deviceId) : undefined;
    if (device === undefined) continue;
    out.push({
      params: { device: ctx.deviceDesignation(device) },
      ...deviceTargetFields(ctx, device.id),
    });
  }
  return out;
}
