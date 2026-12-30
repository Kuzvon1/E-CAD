import { classifyTerminalSide, listStripDevices } from '@ecad/core';
import type {
  BuildTerminalPlan,
  EntityId,
  ReportBuildContext,
  ReportFilter,
  ReportTarget,
  ReportWarning,
  TerminalPlanModel,
  TerminalPlanRow,
  TerminalPlanStrip,
} from '@ecad/core';
import {
  createReportResolver,
  sameStripPin,
  sortTargets,
  structureOfDevice,
  type ReportResolver,
} from './resolve';
import { drain, type Steps } from './steps';
import type { ReportGroupStructure } from './structure';

/** Leiste im Modell mit angehängter Struktur (siehe `ReportGroupStructure`). */
export type TerminalPlanStripWithStructure = TerminalPlanStrip & ReportGroupStructure;

/**
 * Brückenkennungen einer Leiste (`B1`, `B2` …) je (Klemme, Ebene): Brücken nummeriert in Reihenfolge ihrer
 * ersten Klemme in der Leiste, bei gleicher erster Klemme nach Ebene.
 */
function bridgeLabels(
  r: ReportResolver,
  stripId: EntityId,
  position: ReadonlyMap<EntityId, number>,
): Map<string, string> {
  const bridges = r.state
    .getStripBridgeIds(stripId)
    .map((id) => r.state.terminalBridges.get(id))
    .filter((b) => b !== undefined)
    .map((b) => ({
      bridge: b,
      first: Math.min(...b.entryIds.map((id) => position.get(id) ?? Number.MAX_SAFE_INTEGER)),
    }))
    .sort((a, b) => a.first - b.first || a.bridge.level - b.bridge.level);
  const out = new Map<string, string>();
  bridges.forEach(({ bridge }, i) => {
    for (const entryId of bridge.entryIds) {
      out.set(`${entryId}\u0000${String(bridge.level)}`, `B${String(i + 1)}`);
    }
  });
  return out;
}

function buildStrip(
  r: ReportResolver,
  ctx: ReportBuildContext,
  stripId: EntityId,
  designation: string,
  duplicate: boolean,
): TerminalPlanStripWithStructure | null {
  const { state, connections } = ctx;
  const strip = state.terminalStrips.get(stripId);
  const device = strip === undefined ? undefined : state.devices.get(strip.deviceId);
  if (strip === undefined || device === undefined) return null;
  const rel = structureOfDevice(device);
  const entryIds = state.getStripEntryIds(strip.id);
  const position = new Map(entryIds.map((id, i) => [id, i + 1]));
  const bridges = bridgeLabels(r, strip.id, position);
  const rows: TerminalPlanRow[] = [];
  const warnings: ReportWarning[] = [];
  if (duplicate) {
    warnings.push({ messageKey: 'warnings.duplicateDesignation', params: { designation } });
  }
  if (entryIds.length === 0) warnings.push({ messageKey: 'warnings.emptyStrip', params: {} });

  entryIds.forEach((entryId, i) => {
    const entry = state.stripEntries.get(entryId);
    if (entry === undefined) return;
    if (entry.kind === 'accessory') {
      rows.push({
        position: i + 1,
        entryId,
        kind: 'accessory',
        name: '',
        level: null,
        typeName: '',
        accessory: entry.accessory,
        label: entry.label,
        external: [],
        internal: [],
        bridge: null,
        pathReference: '',
      });
      return;
    }
    const type =
      entry.kind === 'terminal' && entry.terminalTypeId !== null
        ? state.terminalTypes.get(entry.terminalTypeId)
        : undefined;
    if (entry.kind === 'terminal' && type === undefined) {
      warnings.push({ messageKey: 'warnings.missingType', params: { terminal: entry.name } });
    }
    const levels = entry.kind === 'terminal' ? entry.levelCount : 1;
    for (let level = 1; level <= levels; level++) {
      const ref = { entryId, level };
      const external: ReportTarget[] = [];
      const internal: ReportTarget[] = [];
      for (const index of connections.connectionsOfStripPin(entryId, level)) {
        const c = connections.connections[index];
        // Brücken erscheinen in der Spalte „Brücke“, nicht als Ziel.
        if (c === undefined || c.kind === 'bridge') continue;
        const target = sameStripPin(r.stripRefOf(c.from), ref) ? c.to : c.from;
        const side = classifyTerminalSide({
          stripLocationNodeId: device.locationNodeId,
          targetLocationNodeId:
            target.type === 'pin' ? (r.endpointDevice(target)?.locationNodeId ?? null) : undefined,
          viaCableCore: c.cableCoreId !== null,
        });
        (side === 'external' ? external : internal).push(r.target(c, target, rel));
      }
      const pathObjectId = ctx.links === true ? r.stripPinObjectId(ref) : undefined;
      rows.push({
        position: i + 1,
        entryId,
        kind: entry.kind,
        name: entry.name,
        level,
        typeName: type?.name ?? '',
        accessory: null,
        label: entry.description,
        external: sortTargets(external),
        internal: sortTargets(internal),
        bridge: bridges.get(`${entryId}\u0000${String(level)}`) ?? null,
        pathReference: r.stripPinPath(ref, rel),
        ...(pathObjectId === undefined ? {} : { pathObjectId }),
      });
    }
  });

  return {
    stripId: strip.id,
    deviceId: device.id,
    kind: strip.kind,
    designation,
    description: device.description,
    rows,
    warnings,
    functionNodeId: device.functionNodeId,
    locationNodeId: device.locationNodeId,
  };
}

/**
 * Klemmenplan (`BuildTerminalPlan`, ADR 0030/0032): alle Leisten nach vollständigem Kennzeichen natürlich
 * sortiert (core `listStripDevices`), Einträge in gespeicherter Reihenfolge, Klemmen eine Zeile je Ebene.
 * Ziele je Seite (intern/extern nach rules `classifyTerminalSide`) relativ zur Struktur der Leiste,
 * Brückenkennung je (Klemme, Ebene), Pfadreferenz der ersten Darstellung. Warnzeilen: doppeltes
 * Kennzeichen, leere Leiste, Klemme ohne Typ.
 */
export function* terminalPlanSteps(
  ctx: ReportBuildContext,
  filter?: ReportFilter,
): Steps<TerminalPlanModel> {
  const r = createReportResolver(ctx);
  const only = filter?.deviceIds === undefined ? null : new Set(filter.deviceIds);
  const listed = listStripDevices(ctx.state).map(({ strip, device }) => ({
    strip,
    device,
    designation: r.deviceText(device),
  }));
  const count = new Map<string, number>();
  for (const l of listed) count.set(l.designation, (count.get(l.designation) ?? 0) + 1);
  const strips: TerminalPlanStrip[] = [];
  for (const l of listed) {
    if (only !== null && !only.has(l.device.id)) continue;
    yield;
    const s = buildStrip(r, ctx, l.strip.id, l.designation, (count.get(l.designation) ?? 0) > 1);
    if (s !== null) strips.push(s);
  }
  return { kind: 'terminalPlan', strips };
}

export const buildTerminalPlan: BuildTerminalPlan = (ctx, filter) =>
  drain(terminalPlanSteps(ctx, filter));
