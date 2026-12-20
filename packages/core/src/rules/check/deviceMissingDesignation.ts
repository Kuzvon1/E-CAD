import { type CheckContext, type Finding, devicePageIds, objectTarget } from './context';

/**
 * `device.missingDesignation`: Betriebsmittel mit mindestens einer Darstellung, aber ohne
 * Produktcode (IEC 81346: jedes Betriebsmittel braucht ein Kennzeichen). Ziele: das Betriebsmittel,
 * dann seine erste Darstellung.
 */
export function checkDeviceMissingDesignation(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const d of ctx.state.devices.values()) {
    if (d.productCode !== '') continue;
    const ids = ctx.state.getDeviceObjectIds(d.id);
    const first = ids.map((id) => ctx.state.pageObjects.get(id)).find((o) => o !== undefined);
    if (first === undefined) continue;
    out.push({
      params: { device: ctx.deviceDesignation(d), description: d.description },
      targets: [objectTarget(first), { type: 'device', deviceId: d.id }],
      pageIds: devicePageIds(ctx, d.id),
    });
  }
  return out;
}
