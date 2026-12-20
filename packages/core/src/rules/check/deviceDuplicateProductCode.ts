import type { Device } from '../../contracts/device';
import { type CheckContext, type Finding, devicePageIds } from './context';

/**
 * `device.duplicateProductCode` (Doppel-BMK): gleicher Produktcode (`K1`) bei verschiedenen
 * Betriebsmitteln. Exakt gleiche Kennzeichen verhindert das Modell (ADR 0016); hier bleibt der Fall
 * „gleicher Produktcode in verschiedenen Strukturen“ (`=A1-K1`, `=A2-K1`). Nach IEC 81346 ist das
 * zulässig, wenn die Struktur Teil des Kennzeichens ist – deshalb Warnung nur bei projektweitem
 * Zählbereich (`numberingScope: 'project'`), sonst Hinweis. Eine Meldung je Produktcode.
 */
export function checkDeviceDuplicateProductCode(ctx: CheckContext): Finding[] {
  const byCode = new Map<string, Device[]>();
  for (const d of ctx.state.devices.values()) {
    if (d.productCode === '') continue;
    const list = byCode.get(d.productCode);
    if (list === undefined) byCode.set(d.productCode, [d]);
    else list.push(d);
  }
  const severity = ctx.state.settings.designation.numberingScope === 'project' ? 'warning' : 'info';
  const out: Finding[] = [];
  const codes = [...byCode.keys()].sort((a, b) => ctx.naturalCompare(a, b));
  for (const code of codes) {
    const devices = byCode.get(code) ?? [];
    if (devices.length < 2) continue;
    const named = devices
      .map((d) => ({ d, text: ctx.deviceDesignation(d) }))
      .sort((a, b) => ctx.naturalCompare(a.text, b.text) || (a.d.id < b.d.id ? -1 : 1));
    out.push({
      params: { code, devices: named.map((x) => x.text).join(', '), count: devices.length },
      targets: named.map((x) => ({ type: 'device', deviceId: x.d.id })),
      severity,
      pageIds: devices.flatMap((d) => devicePageIds(ctx, d.id)),
    });
  }
  return out;
}
