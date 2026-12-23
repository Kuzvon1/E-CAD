import type { FunctionKind, SymbolInstanceObject } from '../../contracts/device';
import { TerminalFunctionKinds, ConnectorPinFunctionKinds } from '../../contracts/terminals';
import { FunctionDefinitions } from '../functionDefinitions';
import { type CheckContext, type Finding, devicePageIds } from './context';
import { symbolFunction } from './netFacts';

/** Darstellungsarten, die bestimmungsgemäß mehrfach als Hauptdarstellung vorkommen. */
const repeatable: ReadonlySet<FunctionKind> = new Set<FunctionKind>([
  ...TerminalFunctionKinds,
  ...ConnectorPinFunctionKinds,
  'plcDigitalInput',
  'plcDigitalOutput',
  'plcAnalogInput',
  'plcAnalogOutput',
  'plcRelayOutput',
  'plcCounterInput',
  'plcPowerSupply',
  'blackBox',
]);

/**
 * `device.multipleMain` (M10): Ein Betriebsmittel hat mehr als eine Darstellung mit der Rolle „Haupt“; dann ist
 * nicht eindeutig, wohin die Querverweise der übrigen Teile zeigen (vgl. IEC 61082, zusammengehörige Teile).
 *
 * Gezählt werden nur Funktionen, die üblicherweise eine Hauptdarstellung sind. Nicht gezählt: Klemmen, Pins,
 * SPS-Kanäle und Black Box (mehrfach bestimmungsgemäß), Darstellungen mit Leisten- oder Kanalzuordnung sowie
 * der thermische Auslöser neben seinem Überlastrelais (Hauptstrom und Auslöser getrennt gezeichnet).
 */
export function checkDeviceMultipleMain(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const d of ctx.state.devices.values()) {
    let mains: { o: SymbolInstanceObject; kind: FunctionKind }[] = [];
    for (const id of ctx.state.getDeviceObjectIds(d.id)) {
      const o = ctx.state.pageObjects.get(id);
      if (o?.kind !== 'symbol' || o.role !== 'main') continue;
      if (o.stripAssignments !== undefined || o.channelAssignments !== undefined) continue;
      const kind = symbolFunction(ctx, o);
      if (kind === undefined || repeatable.has(kind) || !FunctionDefinitions[kind].isMainFunction)
        continue;
      mains.push({ o, kind });
    }
    if (mains.some((m) => m.kind === 'overloadRelay'))
      mains = mains.filter((m) => m.kind !== 'thermalTrip');
    if (mains.length < 2) continue;
    out.push({
      params: { device: ctx.deviceDesignation(d), count: mains.length },
      targets: [{ type: 'device', deviceId: d.id }],
      pageIds: devicePageIds(ctx, d.id),
    });
  }
  return out;
}
