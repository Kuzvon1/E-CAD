import { naturalCompareDesignation, orderedCabinetIds, unplacedOutsideCircuit } from '@ecad/core';
import type {
  BuildCabinetDuctList,
  BuildCabinetLabelList,
  BuildCabinetWiringList,
  Cabinet,
  CabinetDuctListModel,
  CabinetLabelListModel,
  CabinetLabelRow,
  CabinetReportBuildContext,
  CabinetReportGroup,
  CabinetWire,
  CabinetWiringListModel,
  CabinetWiringRow,
  ConnectionEndpoint,
  Device,
  EntityId,
  ReportWarning,
} from '@ecad/core';
import { createReportResolver, type ReportResolver, type Structure } from './resolve';
import { drain, type Steps } from './steps';

/**
 * Berichtsmodelle M8 (ADR 0049): Verdrahtungsliste, Beschriftungsliste, Kanalbelegung, je Schrank eine
 * Gruppe. Aufbau, Verdrahtung, Längen und Füllgrad kommen aus `ctx.cabinetLayout` und `ctx.cabinetWiring`
 * (core); hier wird nichts nachgerechnet.
 */

interface CabinetScope {
  readonly cabinet: Cabinet;
  /** Platzierte Betriebsmittel in Montagereihenfolge (Fläche, oben → unten, links → rechts). */
  readonly placed: readonly Device[];
  /** Gehören nach dem Ort hinein, haben aber keine Platzierung. */
  readonly unplaced: readonly Device[];
  /** Wie `unplaced`, aber nur im Fluidplan, Fließbild oder Übersichtsplan dargestellt: kein Hinweis. */
  readonly unplacedOutsideCircuit: readonly Device[];
  /** Ort des Schranks und gemeinsame Funktion aller Betriebsmittel (sonst `null`). */
  readonly structure: Structure;
}

function scopesOf(ctx: CabinetReportBuildContext): CabinetScope[] {
  const { state, cabinetLayout: layout } = ctx;
  const devicesOf = (ids: readonly EntityId[]): Device[] =>
    ids.flatMap((id) => state.devices.get(id) ?? []);
  const outside = unplacedOutsideCircuit(state);
  return orderedCabinetIds(state).flatMap((cabinetId) => {
    const cabinet = state.cabinets.get(cabinetId);
    if (cabinet === undefined) return [];
    const rank = new Map(state.getCabinetSurfaceIds(cabinetId).map((id, i) => [id, i]));
    const centre = (min: number, max: number): number => Math.floor((min + max) / 2);
    const items = layout.items
      .filter((item) => rank.has(item.surfaceId))
      .sort(
        (a, b) =>
          (rank.get(a.surfaceId) ?? 0) - (rank.get(b.surfaceId) ?? 0) ||
          centre(a.box.minY, a.box.maxY) - centre(b.box.minY, b.box.maxY) ||
          centre(a.box.minX, a.box.maxX) - centre(b.box.minX, b.box.maxX),
      );
    const placed = devicesOf(items.map((item) => item.deviceId));
    const unplaced = devicesOf(layout.unplaced.get(cabinetId) ?? []);
    const unplacedOutsideCircuit = devicesOf(outside.get(cabinetId) ?? []);
    const functions = new Set([...placed, ...unplaced].map((d) => d.functionNodeId));
    const [common = null] = functions;
    return [
      {
        cabinet,
        placed,
        unplaced,
        unplacedOutsideCircuit,
        structure: {
          functionNodeId: functions.size === 1 ? common : null,
          locationNodeId: cabinet.locationNodeId,
        },
      },
    ];
  });
}

function group<Row>(
  scope: CabinetScope,
  rows: readonly Row[],
  warnings: readonly ReportWarning[],
): CabinetReportGroup<Row> {
  return {
    cabinetId: scope.cabinet.id,
    name: scope.cabinet.name,
    ...scope.structure,
    rows,
    warnings,
  };
}

/** Gruppen ohne Zeilen und ohne Warnung entfallen (leerer Bericht → Hinweisseite). */
const nonEmpty = <Row>(groups: CabinetReportGroup<Row>[]): CabinetReportGroup<Row>[] =>
  groups.filter((g) => g.rows.length > 0 || g.warnings.length > 0);

const notPlacedWarnings = (r: ReportResolver, scope: CabinetScope): ReportWarning[] =>
  scope.unplaced.map((device) => ({
    messageKey: 'warnings.cabinetNotPlaced',
    params: { device: r.deviceText(device, scope.structure) },
  }));

/** Betriebsmittel eines Anschlusses; bei Klemmen das der Leiste. */
function deviceIdOf(r: ReportResolver, endpoint: ConnectionEndpoint): EntityId | undefined {
  const ref = r.stripRefOf(endpoint);
  if (ref === null) return r.endpointDevice(endpoint)?.id;
  const stripId = r.state.stripEntries.get(ref.entryId)?.stripId;
  return stripId === undefined ? undefined : r.state.terminalStrips.get(stripId)?.deviceId;
}

/**
 * Fläche für die Bemerkung „über <Fläche>“: die, die nicht die Montageplatte ist; sind beide keine, die des
 * Ziels. '' ohne Flächenwechsel.
 */
function crossedSurface(
  ctx: CabinetReportBuildContext,
  r: ReportResolver,
  wire: CabinetWire,
): string {
  if (!wire.crossesSurface) return '';
  const surfaceOf = (endpoint: ConnectionEndpoint) => {
    const deviceId = deviceIdOf(r, endpoint);
    const item = deviceId === undefined ? undefined : ctx.cabinetLayout.itemByDevice.get(deviceId);
    return item === undefined ? undefined : ctx.state.cabinetSurfaces.get(item.surfaceId);
  };
  const from = surfaceOf(wire.from);
  const to = surfaceOf(wire.to);
  const shown = to !== undefined && to.kind !== 'mountingPlate' ? to : from;
  return shown?.name ?? '';
}

/**
 * Zeile mit zusätzlichem Flächennamen für die Bemerkung „über <Fläche>“. `CabinetWiringRow` hat dafür kein
 * Feld; wie bei `ReportGroupStructure` hängt der Builder es an.
 */
export interface CabinetWiringRowWithSurface extends CabinetWiringRow {
  readonly surface: string;
}

export function* cabinetWiringListSteps(
  ctx: CabinetReportBuildContext,
): Steps<CabinetWiringListModel> {
  const r = createReportResolver(ctx);
  const cabinets: CabinetReportGroup<CabinetWiringRowWithSurface>[] = [];
  for (const scope of scopesOf(ctx)) {
    const warnings = notPlacedWarnings(r, scope);
    const wires = ctx.cabinetWiring.cabinets.get(scope.cabinet.id)?.wires ?? [];
    const rows: CabinetWiringRowWithSurface[] = [];
    for (const wire of wires) {
      yield;
      const from = r.endpointText(wire.from, scope.structure);
      if (wire.to.type === 'open') {
        warnings.push({ messageKey: 'warnings.cabinetOpenEnd', params: { from } });
      }
      rows.push({
        kind: wire.kind,
        from,
        to: r.endpointText(wire.to, scope.structure),
        number: wire.number,
        otherNumbers: wire.otherNumbers,
        crossSection: wire.crossSection,
        color: wire.color,
        estimatedLength: wire.estimatedLength,
        ductNames: wire.ductIds.flatMap((id) => ctx.state.cabinetDucts.get(id)?.name ?? []),
        crossesSurface: wire.crossesSurface,
        notPlaced: wire.lengthStatus === 'notPlaced',
        potential:
          wire.potentialId === null ? '' : (ctx.state.potentials.get(wire.potentialId)?.name ?? ''),
        surface: crossedSurface(ctx, r, wire),
      });
    }
    cabinets.push(group(scope, rows, warnings));
  }
  return { kind: 'cabinetWiringList', cabinets: nonEmpty(cabinets) };
}

export const buildCabinetWiringList: BuildCabinetWiringList = (ctx) =>
  drain(cabinetWiringListSteps(ctx));

function placeText(ctx: CabinetReportBuildContext, deviceId: EntityId): string {
  const item = ctx.cabinetLayout.itemByDevice.get(deviceId);
  if (item === undefined) return '';
  const surface = ctx.state.cabinetSurfaces.get(item.surfaceId)?.name ?? '';
  const rail = item.railId === null ? undefined : ctx.state.cabinetRails.get(item.railId);
  return rail === undefined ? surface : `${surface}, ${rail.name}`;
}

/** Klemmenschilder einer Leiste in Leistenreihenfolge. */
function terminalLabels(
  ctx: CabinetReportBuildContext,
  r: ReportResolver,
  scope: CabinetScope,
  device: Device,
): CabinetLabelRow[] {
  const strip = ctx.state.getStripByDevice(device.id);
  if (strip === undefined) return [];
  const description = r.deviceText(device, scope.structure);
  const place = placeText(ctx, device.id);
  return ctx.state.getStripEntryIds(strip.id).flatMap((id): CabinetLabelRow[] => {
    const entry = ctx.state.stripEntries.get(id);
    return entry?.kind === 'terminal'
      ? [{ kind: 'terminal', text: entry.name, description, place, quantity: 1 }]
      : [];
  });
}

/** Je Leitungsnummer ein Eintrag (auch die ersetzten der Potenzialkette); Anzahl = Enden im Schrank. */
function wireLabels(ctx: CabinetReportBuildContext, cabinetId: EntityId): CabinetLabelRow[] {
  const ends = new Map<string, number>();
  const add = (number: string, count: number): void => {
    if (number !== '') ends.set(number, (ends.get(number) ?? 0) + count);
  };
  for (const wire of ctx.cabinetWiring.cabinets.get(cabinetId)?.wires ?? []) {
    add(wire.number, wire.kind === 'wire' || wire.kind === 'potentialLink' ? 2 : 1);
    // A drawn wire to the potential has one end in the cabinet.
    for (const number of wire.otherNumbers) add(number, 1);
  }
  return [...ends]
    .sort(([a], [b]) => naturalCompareDesignation(a, b))
    .map(([text, quantity]) => ({ kind: 'wire', text, description: '', place: '', quantity }));
}

export function* cabinetLabelListSteps(
  ctx: CabinetReportBuildContext,
): Steps<CabinetLabelListModel> {
  const r = createReportResolver(ctx);
  const cabinets: CabinetReportGroup<CabinetLabelRow>[] = [];
  for (const scope of scopesOf(ctx)) {
    yield;
    // Auch Teile nur aus Fluidplan oder Übersichtsplan brauchen ein Schild.
    const devices = [...scope.placed, ...scope.unplaced, ...scope.unplacedOutsideCircuit];
    const deviceRows = devices.map((device): CabinetLabelRow => ({
      kind: 'device',
      text: r.deviceText(device, scope.structure),
      description: device.description,
      place: placeText(ctx, device.id),
      quantity: 1,
    }));
    const terminals: CabinetLabelRow[] = [];
    for (const device of devices) {
      yield;
      terminals.push(...terminalLabels(ctx, r, scope, device));
    }
    yield;
    const rows = [...deviceRows, ...terminals, ...wireLabels(ctx, scope.cabinet.id)];
    cabinets.push(group(scope, rows, notPlacedWarnings(r, scope)));
  }
  return { kind: 'cabinetLabelList', cabinets: nonEmpty(cabinets) };
}

export const buildCabinetLabelList: BuildCabinetLabelList = (ctx) =>
  drain(cabinetLabelListSteps(ctx));

export const buildCabinetDuctList: BuildCabinetDuctList = (
  ctx: CabinetReportBuildContext,
): CabinetDuctListModel => {
  const { state } = ctx;
  const cabinets = scopesOf(ctx).map((scope) => {
    const wiring = ctx.cabinetWiring.cabinets.get(scope.cabinet.id);
    const rows = (wiring?.ducts ?? []).flatMap((fill) => {
      const duct = state.cabinetDucts.get(fill.ductId);
      if (duct === undefined) return [];
      return [
        {
          ductId: duct.id,
          name: duct.name,
          surface: state.cabinetSurfaces.get(duct.surfaceId)?.name ?? '',
          faceWidth: duct.faceWidth,
          depth: duct.depth,
          length: duct.length,
          wireCount: fill.wireCount,
          unknownDiameterCount: fill.unknownDiameterCount,
          fillPermille: fill.fillPermille,
          limitPercent: fill.limitPercent,
          exceeded: fill.exceeded,
        },
      ];
    });
    // Leitungen ohne Weg fehlen im Füllgrad; das darf nicht still bleiben.
    const missing = wiring?.unroutedWireCount ?? 0;
    const warnings: ReportWarning[] =
      rows.length === 0 || missing === 0
        ? []
        : [{ messageKey: 'warnings.cabinetWiresNotRouted', params: { count: missing } }];
    return group(scope, rows, warnings);
  });
  return { kind: 'cabinetDuctList', cabinets: nonEmpty(cabinets) };
};
