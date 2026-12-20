import { naturalCompareDesignation } from '@ecad/core';
import type {
  BuildCablePlan,
  CablePlanCable,
  CablePlanModel,
  CablePlanRow,
  ConnectionEndpoint,
  DerivedConnection,
  Device,
  EntityId,
  ReportBuildContext,
  ReportFilter,
  ReportTarget,
  ReportWarning,
} from '@ecad/core';
import {
  compareByText,
  createReportResolver,
  structureOfDevice,
  type ReportResolver,
  type Structure,
} from './resolve';
import type { ReportGroupStructure } from './structure';

/** Kabel im Modell mit angehängter Struktur (siehe `ReportGroupStructure`). */
export type CablePlanCableWithStructure = CablePlanCable & ReportGroupStructure;

/**
 * Kabelseiten einer Ader-Verbindung (ADR 0030): Seite A ist (1) der Endpunkt, dessen Betriebsmittel am Ort
 * des Kabels steht, wenn genau einer das tut; sonst (2) der Endpunkt an einer Leiste, wenn genau einer das
 * ist; sonst (3) der mit dem kleineren Sortierschlüssel (`from`).
 */
export function cableSides(
  r: ReportResolver,
  c: DerivedConnection,
  cableLocation: EntityId | null,
): { readonly a: ConnectionEndpoint; readonly b: ConnectionEndpoint } {
  const ends = [c.from, c.to] as const;
  let a = ends.filter(
    (e) => cableLocation !== null && r.endpointDevice(e)?.locationNodeId === cableLocation,
  );
  if (a.length !== 1) a = ends.filter((e) => r.stripRefOf(e) !== null);
  const sideA = a.length === 1 && a[0] !== undefined ? a[0] : c.from;
  return { a: sideA, b: sideA === c.from ? c.to : c.from };
}

/** Häufigster Ort (+) der Ziel-Betriebsmittel; Gleichstand → natürlich kleinster Text; keiner → ''. */
function dominantLocation(r: ReportResolver, ends: readonly ConnectionEndpoint[]): string {
  const counts = new Map<string, number>();
  for (const e of ends) {
    const text = r.locationText(r.endpointDevice(e)?.locationNodeId ?? null);
    if (text !== '') counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  let best = '';
  let bestCount = 0;
  for (const [text, n] of counts) {
    if (n > bestCount || (n === bestCount && naturalCompareDesignation(text, best) < 0)) {
      best = text;
      bestCount = n;
    }
  }
  return best;
}

function connectionText(r: ReportResolver, c: DerivedConnection, rel: Structure): string {
  return `${r.endpointText(c.from, rel)} – ${r.endpointText(c.to, rel)}`;
}

function buildCable(
  r: ReportResolver,
  ctx: ReportBuildContext,
  cableId: EntityId,
  device: Device,
  designation: string,
  duplicate: boolean,
): CablePlanCableWithStructure | null {
  const { state, connections } = ctx;
  const cable = state.cables.get(cableId);
  if (cable === undefined) return null;
  const rel = structureOfDevice(device);
  const coreIds = state.getCableCoreIds(cable.id);
  const ownCores = new Set(coreIds);
  const rows: CablePlanRow[] = [];
  const warnings: ReportWarning[] = [];
  const endsA: ConnectionEndpoint[] = [];
  const endsB: ConnectionEndpoint[] = [];
  if (duplicate) {
    warnings.push({ messageKey: 'warnings.duplicateDesignation', params: { designation } });
  }
  if (coreIds.length === 0) warnings.push({ messageKey: 'warnings.emptyCable', params: {} });

  coreIds.forEach((coreId, i) => {
    const core = state.cableCores.get(coreId);
    if (core === undefined) return;
    const sideA: ReportTarget[] = [];
    const sideB: ReportTarget[] = [];
    const list = connections.connectionsOfCore(coreId);
    for (const index of list) {
      const c = connections.connections[index];
      if (c === undefined) continue;
      const { a, b } = cableSides(r, c, device.locationNodeId);
      endsA.push(a);
      endsB.push(b);
      sideA.push(r.target(c, a, rel));
      sideB.push(r.target(c, b, rel));
      if (
        c.crossSection !== null &&
        core.crossSection !== null &&
        c.crossSection !== core.crossSection
      ) {
        warnings.push({
          messageKey: 'warnings.crossSectionMismatch',
          params: { connection: connectionText(r, c, rel), core: core.designation },
        });
      }
    }
    if (list.length > 1) {
      warnings.push({ messageKey: 'warnings.coreUsedTwice', params: { core: core.designation } });
    }
    if (list.length === 0 && core.role === 'shield') {
      warnings.push({
        messageKey: 'warnings.shieldNotConnected',
        params: { core: core.designation },
      });
    }
    rows.push({
      position: i + 1,
      coreId,
      designation: core.designation,
      color: core.color,
      crossSection: core.crossSection,
      role: core.role,
      sideA,
      sideB,
      reserve: list.length === 0,
    });
  });

  for (const conflict of connections.coreConflicts) {
    if (!conflict.coreIds.some((id) => ownCores.has(id))) continue;
    const c = connections.connections[conflict.connectionIndex];
    if (c === undefined) continue;
    warnings.push({
      messageKey: 'warnings.coreConflict',
      params: {
        connection: connectionText(r, c, rel),
        cores: conflict.coreIds.map((id) => coreLabel(r, id, rel)).join(', '),
      },
    });
  }

  return {
    cableId: cable.id,
    deviceId: device.id,
    designation,
    description: device.description,
    typeName:
      cable.cableTypeId === null ? '' : (state.cableTypes.get(cable.cableTypeId)?.name ?? ''),
    length: cable.length,
    locationA: dominantLocation(r, endsA),
    locationB: dominantLocation(r, endsB),
    rows,
    warnings,
    functionNodeId: device.functionNodeId,
    locationNodeId: device.locationNodeId,
  };
}

/** Ader als `-W1 3` (Kabel relativ zu `rel`) für Warnungen. */
export function coreLabel(r: ReportResolver, coreId: EntityId, rel: Structure): string {
  const owner = r.coreOwner(coreId);
  if (owner === null) return '?';
  return owner.device === undefined
    ? owner.core.designation
    : `${r.deviceText(owner.device, rel)} ${owner.core.designation}`;
}

/**
 * Kabelplan (`BuildCablePlan`, ADR 0030/0032): alle Kabel nach vollständigem Kennzeichen natürlich sortiert,
 * Adern in Kabelreihenfolge, Ziele der Seiten A/B relativ zur Struktur des Kabels (`cableSides`), Ort A/B
 * als häufigster Ort der Ziele. Reserve = Ader ohne Verbindung. Warnzeilen: Schirm nicht aufgelegt, Ader
 * mit mehreren Verbindungen, Aderkonflikt, abweichender Querschnitt, leeres Kabel, doppeltes Kennzeichen.
 */
export const buildCablePlan: BuildCablePlan = (
  ctx: ReportBuildContext,
  filter?: ReportFilter,
): CablePlanModel => {
  const r = createReportResolver(ctx);
  const only = filter?.deviceIds === undefined ? null : new Set(filter.deviceIds);
  const listed: { cableId: EntityId; device: Device; key: string; id: string }[] = [];
  for (const cable of ctx.state.cables.values()) {
    const device = ctx.state.devices.get(cable.deviceId);
    if (device === undefined) continue;
    listed.push({ cableId: cable.id, device, key: r.deviceText(device), id: cable.id });
  }
  listed.sort(compareByText);
  const count = new Map<string, number>();
  for (const l of listed) count.set(l.key, (count.get(l.key) ?? 0) + 1);
  const cables: CablePlanCable[] = [];
  for (const l of listed) {
    if (only !== null && !only.has(l.device.id)) continue;
    const c = buildCable(r, ctx, l.cableId, l.device, l.key, (count.get(l.key) ?? 0) > 1);
    if (c !== null) cables.push(c);
  }
  return { kind: 'cablePlan', cables };
};
