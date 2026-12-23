import type { Net } from '../../contracts/connectivity';
import type { FunctionKind } from '../../contracts/device';
import { resolvePotentialPaths } from '../connectivityRules';
import { type CheckContext, type Finding, devicePageIds } from './context';
import { potentialTypes, symbolFunction } from './netFacts';

const motors: ReadonlySet<FunctionKind> = new Set<FunctionKind>(['motor', 'fan', 'pump']);
const protection: ReadonlySet<FunctionKind> = new Set<FunctionKind>([
  'motorProtectiveSwitch',
  'overloadRelay',
  'thermalTrip',
]);
/** Geräte, hinter denen die Überwachung im Gerät liegen kann: kein Urteil möglich. */
const opaque: ReadonlySet<FunctionKind> = new Set<FunctionKind>(['frequencyConverter', 'blackBox']);

type Verdict = 'protected' | 'unknown' | 'unprotected' | 'unsupplied';

/**
 * Sucht von den Motornetzen gegen die Einspeisung (Potenzialdurchgänge von unten nach oben). Netze mit direkt
 * festgelegtem Potenzial beenden den Zweig; L oder DC+ dort heißt „Einspeisung erreicht“.
 */
function trace(ctx: CheckContext, start: readonly Net[], passed: Set<FunctionKind>): Verdict {
  const seen = new Set<number>(start.map((n) => n.index));
  const queue = [...start];
  let supplied = false;
  let opaqueSeen = false;
  // Die Schlange wächst während des Durchlaufs; `for … of` besucht auch die neuen Einträge.
  for (const net of queue) {
    if (net.potentialIds.length > 0) {
      const types = potentialTypes(ctx, net.potentialIds);
      if (types.has('L') || types.has('DCPlus')) supplied = true;
    }
    for (const pin of net.pins) {
      const o = ctx.state.pageObjects.get(pin.objectId);
      if (o?.kind !== 'symbol') continue;
      const def = ctx.state.projectSymbols.get(o.symbolId)?.definition;
      if (def === undefined) continue;
      if (opaque.has(def.functionKind)) opaqueSeen = true;
      if (net.potentialIds.length > 0) continue;
      for (const [source, target] of resolvePotentialPaths(def)) {
        if (target !== pin.connectionId) continue;
        if (protection.has(def.functionKind)) return 'protected';
        passed.add(def.functionKind);
        const next = ctx.connectivity.netOfPin(o.id, source);
        if (next === undefined || seen.has(next.index)) continue;
        seen.add(next.index);
        queue.push(next);
      }
    }
  }
  if (opaqueSeen) return 'unknown';
  return supplied ? 'unprotected' : 'unsupplied';
}

/**
 * `device.motorWithoutOverload` (M10): In der gezeichneten Zuleitung eines Motors liegt weder
 * Motorschutzschalter noch Überlastrelais (Quelle: IEC 60204-1, Überlastschutz von Motoren). Hinweis: Der
 * Schutz kann im Motor (Temperaturfühler), im Gerät davor oder durch einen Leistungsschalter mit
 * Motorschutzkennlinie erfolgen; das ist der Zeichnung nicht anzusehen.
 *
 * Ohne erreichte Einspeisung (Steckverbindung, unfertiger Schaltplan) und bei Frequenzumrichter oder Black Box
 * im Weg kein Befund. Liegt an irgendeinem Motoranschluss ein Schutzorgan davor (Stern-Dreieck), gilt der
 * Motor als geschützt.
 */
export function checkDeviceMotorWithoutOverload(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const d of ctx.state.devices.values()) {
    const start = new Map<number, Net>();
    let protectedByDevice = false;
    let motor = false;
    for (const id of ctx.state.getDeviceObjectIds(d.id)) {
      const o = ctx.state.pageObjects.get(id);
      if (o?.kind !== 'symbol') continue;
      const kind = symbolFunction(ctx, o);
      if (kind === undefined) continue;
      if (protection.has(kind)) protectedByDevice = true;
      if (!motors.has(kind)) continue;
      motor = true;
      const def = ctx.state.projectSymbols.get(o.symbolId)?.definition;
      for (const c of def?.connections ?? []) {
        const net = ctx.connectivity.netOfPin(o.id, c.id);
        if (net === undefined) continue;
        const types = potentialTypes(ctx, net.potentialIds);
        if (types.has('PE') || types.has('PEN')) continue;
        if (ctx.connectionName(o, c.id).toUpperCase() === 'PE') continue;
        start.set(net.index, net);
      }
    }
    if (!motor || protectedByDevice || start.size === 0) continue;
    const passed = new Set<FunctionKind>();
    if (trace(ctx, [...start.values()], passed) !== 'unprotected') continue;
    out.push({
      params: { device: ctx.deviceDesignation(d) },
      targets: [{ type: 'device', deviceId: d.id }],
      // Fällt z. B. die Sicherung in der Zuleitung weg, wird neu gefragt.
      facts: [...passed].sort(),
      pageIds: devicePageIds(ctx, d.id),
    });
  }
  return out;
}
