import type { Device, FunctionKind, SymbolInstanceObject } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import type { DeviceAssignment } from '../contracts/editing';
import type { EcadResult } from '../contracts/errors';
import { ok } from '../result';
import { proposeProductCode } from '../rules/deviceDesignation';
import { isElectricalPage } from '../rules/discipline';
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
