import type { FunctionKind } from '../../contracts/device';
import { resolveContactKind } from '../contactKind';
import { resolveContactPoles } from '../contactPoles';
import { type CheckContext, type Finding, devicePageIds } from './context';

/** Nur Schütz- und Relaisspulen; die allgemeine Spule kann eine Bremse oder Kupplung ohne Kontakte sein. */
const switchingCoils: ReadonlySet<FunctionKind> = new Set<FunctionKind>([
  'contactorCoil',
  'relayCoil',
  'timeRelayOnDelayCoil',
  'timeRelayOffDelayCoil',
  'latchingRelayCoil',
]);

/**
 * `device.coilWithoutContacts` (M10): Schütz- oder Relaisspule, deren Betriebsmittel im ganzen Projekt keinen
 * Kontakt zeigt. Hinweis: Die Kontakte können noch fehlen oder an anderer Stelle dokumentiert sein.
 * Ein Black-Box-Symbol am selben Betriebsmittel kann die Kontakte enthalten; dann kein Befund.
 */
export function checkDeviceCoilWithoutContacts(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const d of ctx.state.devices.values()) {
    let coil = false;
    let contact = false;
    for (const id of ctx.state.getDeviceObjectIds(d.id)) {
      const o = ctx.state.pageObjects.get(id);
      if (o?.kind !== 'symbol') continue;
      const def = ctx.state.projectSymbols.get(o.symbolId)?.definition;
      if (def === undefined) continue;
      if (switchingCoils.has(def.functionKind)) coil = true;
      else if (
        def.functionKind === 'blackBox' ||
        resolveContactKind(def) !== null ||
        resolveContactPoles(def).length > 0
      )
        contact = true;
    }
    if (!coil || contact) continue;
    out.push({
      params: { device: ctx.deviceDesignation(d) },
      targets: [{ type: 'device', deviceId: d.id }],
      pageIds: devicePageIds(ctx, d.id),
    });
  }
  return out;
}
