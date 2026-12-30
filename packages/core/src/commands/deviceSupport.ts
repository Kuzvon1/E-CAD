import type { Device, FunctionKind, SymbolInstanceObject } from '../contracts/device';
import type { DeviceFunctionStock, DrawnPole } from '../contracts/deviceFunctions';
import type { EntityId } from '../contracts/document';
import type { DeviceAssignment } from '../contracts/editing';
import type { EcadResult } from '../contracts/errors';
import type { SymbolDefinition } from '../contracts/symbol';
import { builderFunctionLookup } from '../deviceFunctions/builderLookup';
import {
  compareDrawnInstances,
  drawnPolesOfInstance,
  isAssignedConnection,
  pageRankOf,
  poleLayout,
} from '../deviceFunctions/drawn';
import { nameFromStock } from '../deviceFunctions/naming';
import { resolveDeviceStock } from '../deviceFunctions/stock';
import { hasNumberableContacts, numberContacts } from '../rules/contactNumbering';
import { ok } from '../result';
import { proposeProductCode } from '../rules/deviceDesignation';
import { disciplineOfKind, isElectricalPage } from '../rules/discipline';
import { FunctionDefinitions } from '../rules/functionDefinitions';
import type { ChangeBuilder } from './builder';
import { failResult } from './helpers';

/** Funktion der Instanz laut Projektsymbol (`null`, wenn das Projektsymbol fehlt). */
export function instanceFunction(
  b: ChangeBuilder,
  inst: SymbolInstanceObject,
): FunctionKind | null {
  return b.symbol(inst.symbolId)?.definition.functionKind ?? null;
}

export function isMainFunction(kind: FunctionKind | null): boolean {
  return kind !== null && FunctionDefinitions[kind].isMainFunction;
}

/** Anderes Betriebsmittel mit gleichem Kennzeichen (Funktion, Ort, Produktcode) oder `undefined`. */
export function findDesignationConflict(
  b: ChangeBuilder,
  functionNodeId: EntityId | null,
  locationNodeId: EntityId | null,
  productCode: string,
  exceptDeviceId?: EntityId,
): Device | undefined {
  if (productCode === '') return undefined;
  for (const d of b.allDevices()) {
    if (
      d.id !== exceptDeviceId &&
      d.productCode === productCode &&
      d.functionNodeId === functionNodeId &&
      d.locationNodeId === locationNodeId
    ) {
      return d;
    }
  }
  return undefined;
}

export function checkStructureRefs(
  b: ChangeBuilder,
  functionNodeId: EntityId | null,
  locationNodeId: EntityId | null,
): EcadResult<void> {
  if (
    functionNodeId !== null &&
    b.state.structureNodes.get(functionNodeId)?.aspect !== 'function'
  ) {
    return failResult('unknownStructureNode', { id: functionNodeId });
  }
  if (
    locationNodeId !== null &&
    b.state.structureNodes.get(locationNodeId)?.aspect !== 'location'
  ) {
    return failResult('unknownStructureNode', { id: locationNodeId });
  }
  return ok(undefined);
}

/** Nächster Produktcode (Auto-BMK) über alle Betriebsmittel des Entwurfs. */
export function autoProductCode(
  b: ChangeBuilder,
  kind: FunctionKind,
  functionNodeId: EntityId | null,
  locationNodeId: EntityId | null,
): string {
  return proposeProductCode(
    b.allDevices(),
    { functionKind: kind, functionNodeId, locationNodeId },
    b.state.settings.designation,
  );
}

/**
 * Legt ein neues Betriebsmittel für eine Zuordnung `new` an (noch nicht im Entwurf).
 * `defaultFunction`/`defaultLocation`: Struktur der Seite. Auto-BMK nur bei
 * `DesignationSettings.autoAssignOnPlace` und fehlendem `productCode`.
 */
export function buildNewDevice(
  b: ChangeBuilder,
  assignment: Extract<DeviceAssignment, { type: 'new' }>,
  defaults: { functionNodeId: EntityId | null; locationNodeId: EntityId | null },
  kind: FunctionKind,
  id: EntityId,
): EcadResult<Device> {
  const fn =
    assignment.functionNodeId === undefined ? defaults.functionNodeId : assignment.functionNodeId;
  const loc =
    assignment.locationNodeId === undefined ? defaults.locationNodeId : assignment.locationNodeId;
  const refs = checkStructureRefs(b, fn, loc);
  if (!refs.ok) return refs;
  const code =
    assignment.productCode ??
    (b.state.settings.designation.autoAssignOnPlace ? autoProductCode(b, kind, fn, loc) : '');
  const clash = findDesignationConflict(b, fn, loc, code);
  if (clash !== undefined) return failResult('duplicateDesignation', { deviceId: clash.id });
  return ok({
    id,
    functionNodeId: fn,
    locationNodeId: loc,
    productCode: code,
    description: assignment.description ?? '',
    properties: {},
  });
}

// --- Rollen über Fachrichtungen (M11, ADR 0066) ------------------------------------------------

type RoleCandidate = Pick<SymbolInstanceObject, 'id' | 'pageId' | 'symbolId'>;

/** Hauptfunktion auf einer elektrischen Seite. */
export function isElectricalMainFunction(b: ChangeBuilder, inst: RoleCandidate): boolean {
  const kind = b.symbol(inst.symbolId)?.definition.functionKind ?? null;
  return isElectricalPage(b.state, inst.pageId) && isMainFunction(kind);
}

/**
 * Darf die Darstellung Hauptdarstellung sein? Eine nicht elektrische nicht, solange das Betriebsmittel eine
 * elektrische Hauptfunktion hat.
 */
export function mayBeMain(b: ChangeBuilder, deviceId: EntityId, inst: RoleCandidate): boolean {
  if (isElectricalPage(b.state, inst.pageId)) return true;
  return !b
    .instancesOfDevice(deviceId)
    .some((i) => i.id !== inst.id && isElectricalMainFunction(b, i));
}

/**
 * Eine elektrische Hauptfunktion übernimmt die Rolle `main` von einer nicht elektrischen Darstellung: Diese
 * wird `secondary` (gleiches ChangeSet). Liefert, ob die Rolle übergeht.
 */
export function takeOverMainRole(
  b: ChangeBuilder,
  deviceId: EntityId,
  inst: RoleCandidate,
): boolean {
  if (!isElectricalMainFunction(b, inst)) return false;
  const holders = b
    .instancesOfDevice(deviceId)
    .filter((i) => i.id !== inst.id && i.role === 'main');
  if (holders.length === 0 || holders.some((i) => isElectricalPage(b.state, i.pageId))) {
    return false;
  }
  for (const i of holders) b.putObject({ ...i, role: 'secondary' });
  return true;
}

// --- Kontakte benennen (M13, ADR 0081; M14, ADR 0087) -------------------------------------------------------

/** Wie `isElectricalPage`, kennt aber auch erst im Entwurf angelegte Seiten. */
function onElectricalPage(b: ChangeBuilder, pageId: EntityId): boolean {
  const page = b.page(pageId);
  return page === undefined || disciplineOfKind(page.kind) === 'electrical';
}

function effectiveNames(b: ChangeBuilder, inst: SymbolInstanceObject): string[] {
  const connections = b.symbol(inst.symbolId)?.definition.connections ?? [];
  return connections
    .filter((c) => !isAssignedConnection(inst, c.id))
    .map((c) => inst.connectionNames[c.id] ?? c.defaultName)
    .filter((name) => name !== '');
}

/** Neue `connectionNames` einer Darstellung; zugeordnete Anschlüsse behalten ihren Stand. */
function withNames(
  inst: SymbolInstanceObject,
  names: Readonly<Record<string, string>>,
): SymbolInstanceObject {
  return {
    ...inst,
    connectionNames: Object.fromEntries([
      ...Object.entries(names).filter(([id]) => !isAssignedConnection(inst, id)),
      ...Object.entries(inst.connectionNames).filter(([id]) => isAssignedConnection(inst, id)),
    ]),
  };
}

export interface NumberNewContactsOptions {
  /** Neu gesetztes Symbol: Es bringt keine Namen mit, die Reihenfolge des Vorrats entscheidet. */
  readonly placing?: boolean;
  /** Gewählte Pole des Vorrats (`StockPole.key`). */
  readonly preferred?: readonly string[] | undefined;
  /** Geräte ohne Vorrat auslassen. */
  readonly stockOnly?: boolean;
}

/** Namen aus dem Vorrat (ADR 0087); für Pole, die leer ausgehen, zählt `NumberContacts` weiter. */
function namesFromDeviceStock(
  inst: SymbolInstanceObject,
  definition: SymbolDefinition,
  stock: DeviceFunctionStock,
  drawn: readonly DrawnPole[],
  occupiedNames: readonly string[],
  options: NumberNewContactsOptions,
): Readonly<Record<string, string>> {
  const brought =
    options.placing === true
      ? inst.connectionNames
      : {
          ...inst.connectionNames,
          ...Object.fromEntries(
            definition.connections.map((c) => [c.id, inst.connectionNames[c.id] ?? c.defaultName]),
          ),
        };
  const named = nameFromStock({
    definition,
    connectionNames: brought,
    stock,
    occupied: drawn,
    preferred: options.preferred,
  });
  const names = named.connectionNames;
  if (!named.exhausted) return names;

  // Versorgte Pole für die Zählung leeren: Ohne Namen fasst sie sie nicht an und verbraucht keine Ziffer.
  const layout = poleLayout(definition);
  const served = new Set(
    layout.filter((p) => named.taken[p.poleIndex] !== null).flatMap((p) => p.connectionIds),
  );
  const defaults = new Map(definition.connections.map((c) => [c.id, c.defaultName]));
  const counted = numberContacts({
    definition,
    connectionNames: {
      ...names,
      ...Object.fromEntries([...served].map((id) => [id, ''])),
    },
    occupiedNames: [
      ...occupiedNames,
      ...stock.poles.flatMap((p) => p.names),
      ...[...served].map((id) => names[id] ?? defaults.get(id) ?? ''),
    ],
  }).connectionNames;
  return Object.fromEntries([
    ...Object.entries(counted).filter(([id]) => !served.has(id)),
    ...Object.entries(names).filter(([id]) => served.has(id)),
  ]);
}

/**
 * Benennt die Anschlüsse der Darstellungen, die in diesem Schritt an ihr Betriebsmittel kommen (schon in den Entwurf
 * geschrieben). Hat das Gerät Artikel mit Funktionen, kommen die Namen aus dem Vorrat (ADR 0087), sonst wird gezählt
 * (ADR 0081). Reihenfolge: Seite, x, y, ID. Darstellungen, die schon dort hingen, bleiben unverändert.
 */
export function numberNewContacts(
  b: ChangeBuilder,
  objectIds: readonly EntityId[],
  options: NumberNewContactsOptions = {},
): void {
  const lookup = builderFunctionLookup(b);
  const stocks = new Map<EntityId, DeviceFunctionStock | null>();
  const stockOf = (deviceId: EntityId): DeviceFunctionStock | null => {
    let stock = stocks.get(deviceId);
    if (stock === undefined) {
      stock = resolveDeviceStock(lookup, deviceId);
      stocks.set(deviceId, stock);
    }
    return stock;
  };
  const pending = new Map<EntityId, SymbolInstanceObject>();
  for (const id of objectIds) {
    const inst = b.instance(id);
    if (inst === undefined || inst.deviceId === null) continue;
    const definition = b.symbol(inst.symbolId)?.definition;
    if (definition === undefined || !onElectricalPage(b, inst.pageId)) continue;
    const concerned =
      stockOf(inst.deviceId) === null
        ? options.stockOnly !== true && hasNumberableContacts(definition)
        : poleLayout(definition).length > 0;
    if (concerned) pending.set(id, inst);
  }
  if (pending.size === 0) return;

  const inDrawingOrder = compareDrawnInstances(pageRankOf(b.state));
  const ordered = [...pending.values()].sort(inDrawingOrder);

  const known = new Map<EntityId, { readonly names: string[]; readonly drawn: DrawnPole[] }>();
  for (const inst of ordered) {
    const definition = b.symbol(inst.symbolId)?.definition;
    if (definition === undefined || inst.deviceId === null) continue;
    const stock = stockOf(inst.deviceId);
    const drawnPoles = (i: SymbolInstanceObject): readonly DrawnPole[] => {
      const d = stock === null ? undefined : b.symbol(i.symbolId)?.definition;
      return d === undefined ? [] : drawnPolesOfInstance(i, d);
    };
    let occupied = known.get(inst.deviceId);
    if (occupied === undefined) {
      const others = b
        .instancesOfDevice(inst.deviceId)
        .filter((i) => !pending.has(i.id) && onElectricalPage(b, i.pageId));
      if (stock !== null) others.sort(inDrawingOrder);
      occupied = {
        names: others.flatMap((i) => effectiveNames(b, i)),
        drawn: others.flatMap(drawnPoles),
      };
      known.set(inst.deviceId, occupied);
    }
    const names =
      stock === null
        ? numberContacts({
            definition,
            connectionNames: inst.connectionNames,
            occupiedNames: occupied.names,
          }).connectionNames
        : namesFromDeviceStock(inst, definition, stock, occupied.drawn, occupied.names, options);
    const next = withNames(inst, names);
    b.putObject(next);
    occupied.names.push(...effectiveNames(b, next));
    occupied.drawn.push(...drawnPoles(next));
  }
}
