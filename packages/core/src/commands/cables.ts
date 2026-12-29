import type {
  Cable,
  CableCommandFactories,
  CableCore,
  CableDefinitionObject,
  CableType,
  CableTypeCore,
  CoreAssignmentStrategy,
  CoreAssignmentWire,
  FindWiresCrossingSegment,
} from '../contracts/cables';
import { CableLimits, CoreAssignmentStrategies } from '../contracts/cables';
import type { ChangeSet } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type { Point } from '../contracts/geometry';
import type { WireObject } from '../contracts/wiring';
import { computeConnectivity } from '../connectivity/compute';
import { checkCableCore, checkCableType } from '../model/terminalCableValidate';
import { ok } from '../result';
import { isElectricalPage } from '../rules/discipline';
import { planCoreAssignment } from '../rules/cableRules';
import { CableLetterCodes } from '../rules/stripRules';
import { wirePoints } from '../wiring/layout';
import { ChangeBuilder } from './builder';
import { failResult, roundDeep } from './helpers';
import {
  buildOwnerDevice,
  checkShape,
  insertCores,
  ownerFreeDevice,
  positionBefore,
  reject,
  removeCableContents,
  withoutCore,
} from './stripSupport';
import { WireDraft, reconcileWires } from './wireSupport';

/**
 * Befehle für Kabel, Adern, Kabeltypen und die Kabeldefinitionslinie (Contract `CableCommandFactories`,
 * cables.ts; ADR 0029). Je Befehl ein ChangeSet. Fehler: `INVALID_DOCUMENT_CHANGE` mit
 * `params.reason` = `cables.<grund>` (i18n `commandErrors.cables.<grund>`).
 */

const ID_PLACEHOLDER = '00000000-0000-4000-8000-000000000000';

// ---------------------------------------------------------------------------
// Geometrie: gekreuzte Leitungen
// ---------------------------------------------------------------------------

/** Parameter `t` (0..1 entlang a–b) des Schnittpunkts zweier Strecken oder `null` (parallel/kein Schnitt). */
export function segmentIntersection(a: Point, b: Point, c: Point, d: Point): number | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denom = rx * sy - ry * sx;
  if (denom === 0) return null;
  const qx = c.x - a.x;
  const qy = c.y - a.y;
  const t = (qx * sy - qy * sx) / denom;
  const u = (qx * ry - qy * rx) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return t;
}

/**
 * Contract `FindWiresCrossingSegment`: Leitungen der Seite, deren Strecken die Strecke start–end schneiden
 * (Berührung zählt; parallel überlappende Strecken zählen nicht), je Leitung der Schnittpunkt nächst
 * `start` (gerundet), sortiert nach Abstand von `start`, dann Leitungs-ID.
 */
export const findWiresCrossingSegment: FindWiresCrossingSegment = (state, pageId, start, end) => {
  const out: { wireId: EntityId; point: Point; t: number }[] = [];
  if (start.x === end.x && start.y === end.y) return [];
  if (!isElectricalPage(state, pageId)) return [];
  for (const id of state.getPageObjectIds(pageId)) {
    const w = state.pageObjects.get(id);
    if (w?.kind !== 'wire') continue;
    const pts = wirePoints(state, w);
    let best: number | null = null;
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i];
      const q = pts[i + 1];
      if (p === undefined || q === undefined) continue;
      const t = segmentIntersection(start, end, p, q);
      if (t !== null && (best === null || t < best)) best = t;
    }
    if (best === null) continue;
    out.push({
      wireId: w.id,
      t: best,
      point: {
        x: Math.round(start.x + (end.x - start.x) * best) + 0,
        y: Math.round(start.y + (end.y - start.y) * best) + 0,
      },
    });
  }
  out.sort((p, q) => p.t - q.t || (p.wireId < q.wireId ? -1 : p.wireId > q.wireId ? 1 : 0));
  return out.map(({ wireId, point }) => ({ wireId, point }));
};

// ---------------------------------------------------------------------------
// Hilfen
// ---------------------------------------------------------------------------

function lookupCable(b: ChangeBuilder, cableId: EntityId): EcadResult<Cable> {
  const c = b.get('cable', cableId);
  if (c === undefined) return reject('commandErrors.cables.unknownCable', { id: cableId });
  return ok(c);
}

function lookupCore(b: ChangeBuilder, coreId: EntityId): EcadResult<CableCore> {
  const c = b.get('cableCore', coreId);
  if (c === undefined) return reject('commandErrors.cables.unknownCore', { id: coreId });
  return ok(c);
}

function checkCoreShape(core: CableCore): EcadResult<void> {
  return checkShape('commandErrors.cables.invalidCore', () => {
    checkCableCore({ ...core, id: ID_PLACEHOLDER, cableId: ID_PLACEHOLDER });
  });
}

function designationTaken(
  b: ChangeBuilder,
  cableId: EntityId,
  designation: string,
  except: ReadonlySet<EntityId>,
): boolean {
  return b.coresOfCable(cableId).some((c) => c.designation === designation && !except.has(c.id));
}

function coreFromType(core: CableTypeCore, cableId: EntityId, id: EntityId): CableCore {
  return {
    id,
    cableId,
    sortIndex: 0,
    designation: core.designation,
    color: core.color,
    crossSection: core.crossSection,
    role: core.role,
  };
}

function checkLength(length: number | null): EcadResult<void> {
  if (length === null) return ok(undefined);
  if (!Number.isSafeInteger(length) || length < 1 || length > CableLimits.maxLength) {
    return reject('commandErrors.cables.invalidLength');
  }
  return ok(undefined);
}

/** Leitungen eines Zustands mit Netzzugehörigkeit PE/PEN (direkt oder weitergegeben). */
function protectiveEarthWires(state: DocumentState, wireIds: readonly EntityId[]): Set<EntityId> {
  const out = new Set<EntityId>();
  if (wireIds.length === 0) return out;
  const model = computeConnectivity(state);
  for (const id of wireIds) {
    const net = model.netOfObject(id);
    if (net === undefined) continue;
    const pe = [...net.potentialIds, ...net.propagatedPotentialIds].some((p) => {
      const t = state.potentials.get(p)?.type;
      return t === 'PE' || t === 'PEN';
    });
    if (pe) out.add(id);
  }
  return out;
}

/**
 * Ordnet Leitungen freien Adern zu (rules/ `planCoreAssignment`). Leitungen, die schon eine Ader tragen,
 * bleiben unverändert; frei = Ader ohne Leitung. Ergebnis: Anzahl neu zugeordneter Leitungen.
 */
function assignInDraft(
  b: ChangeBuilder,
  wires: readonly WireObject[],
  cable: Cable,
  strategy: CoreAssignmentStrategy,
): number {
  const open = wires.filter((w) => w.cableCoreId === undefined);
  if (open.length === 0) return 0;
  const free = b.coresOfCable(cable.id).filter((c) => b.wiresOfCore(c.id).length === 0);
  const pe = protectiveEarthWires(
    b.state,
    open.map((w) => w.id),
  );
  const input: CoreAssignmentWire[] = open.map((w) => ({
    wireId: w.id,
    color: w.attributes.color,
    protectiveEarth: pe.has(w.id),
  }));
  let count = 0;
  for (const p of planCoreAssignment(input, free, strategy)) {
    if (p.coreId === null) continue;
    const w = b.object(p.wireId);
    if (w?.kind !== 'wire') continue;
    b.putObject({ ...w, cableCoreId: p.coreId });
    count += 1;
  }
  return count;
}

function newCable(
  b: ChangeBuilder,
  input: Parameters<CableCommandFactories['createCable']>[0],
  generateId: () => EntityId,
): EcadResult<Cable> {
  if (b.state.cables.size >= CableLimits.maxCables)
    return reject('commandErrors.cables.tooManyCables');
  let type: CableType | undefined;
  if (input.cableTypeId !== null) {
    type = b.get('cableType', input.cableTypeId);
    if (type === undefined) {
      return reject('commandErrors.cables.unknownCableType', { id: input.cableTypeId });
    }
  }
  const length = input.length ?? null;
  const len = checkLength(length);
  if (!len.ok) return len;
  let deviceId: EntityId;
  if ('existingDeviceId' in input.device) {
    const d = ownerFreeDevice(b, input.device.existingDeviceId, 'cables');
    if (!d.ok) return d;
    deviceId = d.value.id;
  } else {
    const d = buildOwnerDevice(b, input.device, CableLetterCodes, generateId());
    if (!d.ok) return d;
    b.putDevice(d.value);
    deviceId = d.value.id;
  }
  const cable: Cable = { id: generateId(), deviceId, cableTypeId: type?.id ?? null, length };
  b.put('cable', cable);
  if (type !== undefined) {
    insertCores(
      b,
      cable.id,
      0,
      type.cores.map((c) => coreFromType(c, cable.id, generateId())),
    );
  }
  return ok(cable);
}

// ---------------------------------------------------------------------------
// Kabel
// ---------------------------------------------------------------------------

export const createCable: CableCommandFactories['createCable'] = (input) => ({
  labelKey: 'commands.createCable',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const c = newCable(b, input, generateId);
    if (!c.ok) return c;
    return ok(b.build());
  },
});

export const deleteCable: CableCommandFactories['deleteCable'] = (cableId, options) => ({
  labelKey: 'commands.deleteCable',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const cable = lookupCable(b, cableId);
    if (!cable.ok) return cable;
    for (const o of b.cableDefinitionsOfDevice(cable.value.deviceId)) {
      if (state.layers.get(o.layerId)?.locked === true)
        return failResult('layerLocked', { id: o.id });
    }
    removeCableContents(b, cable.value);
    if (!options.keepDevice) {
      const deviceId = cable.value.deviceId;
      for (const inst of b.instancesOfDevice(deviceId)) {
        if (state.layers.get(inst.layerId)?.locked === true) {
          return failResult('layerLocked', { id: inst.id });
        }
        b.removeObject(inst.id);
      }
      b.removeDevice(deviceId);
      reconcileWires(new WireDraft(b));
    }
    return ok(b.build());
  },
});

export const updateCable: CableCommandFactories['updateCable'] = (cableId, patch) => ({
  labelKey: 'commands.updateCable',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const cable = lookupCable(b, cableId);
    if (!cable.ok) return cable;
    const length = patch.length === undefined ? cable.value.length : patch.length;
    const len = checkLength(length);
    if (!len.ok) return len;
    b.put('cable', { ...cable.value, length });
    return ok(b.build());
  },
});

export const applyCableType: CableCommandFactories['applyCableType'] = (cableId, cableTypeId) => ({
  labelKey: 'commands.applyCableType',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const r = applyCableTypeInDraft(b, cableId, cableTypeId, generateId);
    if (!r.ok) return r;
    return ok(b.build());
  },
});

/** Kern von `applyCableType` im Entwurf (auch für das Eigenschaftenfenster). */
export function applyCableTypeInDraft(
  b: ChangeBuilder,
  cableId: EntityId,
  cableTypeId: EntityId,
  generateId: () => EntityId,
): EcadResult<void> {
  const cable = lookupCable(b, cableId);
  if (!cable.ok) return cable;
  const type = b.get('cableType', cableTypeId);
  if (type === undefined)
    return reject('commandErrors.cables.unknownCableType', { id: cableTypeId });
  const cores = b.coresOfCable(cableId);
  for (const extra of cores.slice(type.cores.length)) {
    if (b.wiresOfCore(extra.id).length > 0) {
      return reject('commandErrors.cables.coresInUse', { id: extra.id });
    }
  }
  for (const extra of cores.slice(type.cores.length)) b.remove('cableCore', extra.id);
  type.cores.forEach((tc, i) => {
    const cur = cores[i];
    if (cur !== undefined) {
      b.put('cableCore', {
        ...cur,
        designation: tc.designation,
        color: tc.color,
        crossSection: tc.crossSection,
        role: tc.role,
      });
    }
  });
  const added = type.cores.slice(cores.length).map((tc) => coreFromType(tc, cableId, generateId()));
  if (added.length > 0) insertCores(b, cableId, b.coresOfCable(cableId).length, added);
  b.put('cable', { ...cable.value, cableTypeId: type.id });
  return ok(undefined);
}

/** Kern von `updateCable` im Entwurf. */
export function applyCableLength(
  b: ChangeBuilder,
  cableId: EntityId,
  length: number | null,
): EcadResult<void> {
  const cable = lookupCable(b, cableId);
  if (!cable.ok) return cable;
  const len = checkLength(length);
  if (!len.ok) return len;
  b.put('cable', { ...cable.value, length });
  return ok(undefined);
}

// ---------------------------------------------------------------------------
// Adern
// ---------------------------------------------------------------------------

export const addCores: CableCommandFactories['addCores'] = (cableId, cores, beforeCoreId) => ({
  labelKey: 'commands.addCableCores',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const cable = lookupCable(b, cableId);
    if (!cable.ok) return cable;
    const order = b.coresOfCable(cableId);
    const pos = positionBefore(order, beforeCoreId);
    if (pos < 0) return reject('commandErrors.cables.unknownCore', { id: beforeCoreId ?? '' });
    if (order.length + cores.length > CableLimits.maxCores) {
      return reject('commandErrors.cables.tooManyCores', { id: cableId });
    }
    const seen = new Set<string>();
    const built: CableCore[] = [];
    for (const input of cores) {
      const core = coreFromType(input, cableId, generateId());
      const shape = checkCoreShape(core);
      if (!shape.ok) return shape;
      if (seen.has(core.designation) || designationTaken(b, cableId, core.designation, new Set())) {
        return reject('commandErrors.cables.duplicateCoreDesignation', {
          designation: core.designation,
        });
      }
      seen.add(core.designation);
      built.push(core);
    }
    insertCores(b, cableId, pos, built);
    return ok(b.build());
  },
});

export const updateCore: CableCommandFactories['updateCore'] = (coreId, patch) => ({
  labelKey: 'commands.updateCableCore',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const core = lookupCore(b, coreId);
    if (!core.ok) return core;
    const next: CableCore = {
      ...core.value,
      designation: patch.designation ?? core.value.designation,
      color: patch.color === undefined ? core.value.color : patch.color,
      crossSection: patch.crossSection === undefined ? core.value.crossSection : patch.crossSection,
      role: patch.role ?? core.value.role,
    };
    const shape = checkCoreShape(next);
    if (!shape.ok) return shape;
    if (designationTaken(b, next.cableId, next.designation, new Set([coreId]))) {
      return reject('commandErrors.cables.duplicateCoreDesignation', {
        designation: next.designation,
      });
    }
    b.put('cableCore', next);
    return ok(b.build());
  },
});

export const moveCores: CableCommandFactories['moveCores'] = (cableId, coreIds, beforeCoreId) => ({
  labelKey: 'commands.moveCableCores',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const cable = lookupCable(b, cableId);
    if (!cable.ok) return cable;
    const moving = new Set(coreIds);
    const all = b.coresOfCable(cableId);
    for (const id of moving) {
      if (!all.some((c) => c.id === id)) return reject('commandErrors.cables.unknownCore', { id });
    }
    if (beforeCoreId !== null && moving.has(beforeCoreId)) {
      return reject('commandErrors.cables.invalidMoveTarget', { id: beforeCoreId });
    }
    const rest = all.filter((c) => !moving.has(c.id));
    const pos = positionBefore(rest, beforeCoreId);
    if (pos < 0) return reject('commandErrors.cables.unknownCore', { id: beforeCoreId ?? '' });
    insertCores(
      b,
      cableId,
      pos,
      all.filter((c) => moving.has(c.id)),
    );
    return ok(b.build());
  },
});

export const deleteCores: CableCommandFactories['deleteCores'] = (coreIds) => ({
  labelKey: 'commands.deleteCableCores',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    for (const id of new Set(coreIds)) {
      const core = lookupCore(b, id);
      if (!core.ok) return core;
      for (const w of b.wiresOfCore(id)) {
        if (state.layers.get(w.layerId)?.locked === true)
          return failResult('layerLocked', { id: w.id });
        b.putObject(withoutCore(w));
      }
      b.remove('cableCore', id);
    }
    return ok(b.build());
  },
});

// ---------------------------------------------------------------------------
// Zuordnung Leitung → Ader
// ---------------------------------------------------------------------------

function lookupWires(b: ChangeBuilder, wireIds: readonly EntityId[]): EcadResult<WireObject[]> {
  const out: WireObject[] = [];
  for (const id of new Set(wireIds)) {
    const w = b.object(id);
    if (w === undefined) return failResult('unknownObject', { id });
    if (w.kind !== 'wire') return reject('commandErrors.cables.notAWire', { id });
    if (b.state.layers.get(w.layerId)?.locked === true) return failResult('layerLocked', { id });
    if (!isElectricalPage(b.state, w.pageId)) return failResult('notOnThisPageKind', { id });
    out.push(w);
  }
  return ok(out);
}

function checkStrategy(strategy: CoreAssignmentStrategy): EcadResult<void> {
  if (!(CoreAssignmentStrategies as readonly string[]).includes(strategy)) {
    return reject('commandErrors.cables.invalidStrategy');
  }
  return ok(undefined);
}

export const assignCores: CableCommandFactories['assignCores'] = (wireIds, cableId, strategy) => ({
  labelKey: 'commands.assignCableCores',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const s = checkStrategy(strategy);
    if (!s.ok) return s;
    const cable = lookupCable(b, cableId);
    if (!cable.ok) return cable;
    const wires = lookupWires(b, wireIds);
    if (!wires.ok) return wires;
    assignInDraft(b, wires.value, cable.value, strategy);
    return ok(b.build());
  },
});

export const setWireCore: CableCommandFactories['setWireCore'] = (wireId, coreId) => ({
  labelKey: coreId === null ? 'commands.clearWireCore' : 'commands.setWireCore',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const wires = lookupWires(b, [wireId]);
    if (!wires.ok) return wires;
    const w = wires.value[0];
    if (w === undefined) return failResult('unknownObject', { id: wireId });
    if (coreId === null) {
      b.putObject(withoutCore(w));
    } else {
      const core = lookupCore(b, coreId);
      if (!core.ok) return core;
      b.putObject({ ...w, cableCoreId: coreId });
    }
    return ok(b.build());
  },
});

// ---------------------------------------------------------------------------
// Kabeldefinitionslinie
// ---------------------------------------------------------------------------

export const placeCableDefinition: CableCommandFactories['placeCableDefinition'] = (input) => ({
  labelKey: 'commands.placeCableDefinition',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const page = state.pages.get(input.pageId);
    if (page === undefined) return failResult('unknownPage', { id: input.pageId });
    if (!isElectricalPage(state, input.pageId)) return failResult('notOnThisPageKind');
    const layerId = input.layerId ?? BuiltinIds.layers.cables;
    const layer = state.layers.get(layerId);
    if (layer === undefined) return failResult('unknownLayer', { id: layerId });
    if (layer.locked) return failResult('layerLocked', { id: layerId });
    const s = checkStrategy(input.strategy);
    if (!s.ok) return s;
    const start = roundDeep(input.start);
    const end = roundDeep(input.end);
    if (start.x === end.x && start.y === end.y)
      return reject('commandErrors.cables.degenerateLine');
    let cable: Cable;
    if (input.cable.type === 'existing') {
      const c = lookupCable(b, input.cable.cableId);
      if (!c.ok) return c;
      cable = c.value;
    } else {
      const c = newCable(
        b,
        { device: input.cable.device, cableTypeId: input.cable.cableTypeId },
        generateId,
      );
      if (!c.ok) return c;
      cable = c.value;
    }
    const object: CableDefinitionObject = {
      id: generateId(),
      pageId: input.pageId,
      layerId,
      z: b.topZ(input.pageId, layerId) + 1,
      kind: 'cableDefinition',
      deviceId: cable.deviceId,
      start,
      end,
      label: null,
    };
    b.putObject(object);
    if (input.assignCrossedWires) {
      const crossed: WireObject[] = [];
      for (const hit of findWiresCrossingSegment(state, input.pageId, start, end)) {
        const w = b.object(hit.wireId);
        if (w?.kind !== 'wire' || state.layers.get(w.layerId)?.locked === true) continue;
        crossed.push(w);
      }
      assignInDraft(b, crossed, cable, input.strategy);
    }
    return ok(b.build());
  },
});

// ---------------------------------------------------------------------------
// Kabeltypen
// ---------------------------------------------------------------------------

function checkCableTypeShape(type: CableType): EcadResult<void> {
  return checkShape('commandErrors.cables.invalidCableType', () => {
    checkCableType({ ...type, id: ID_PLACEHOLDER });
  });
}

function cableTypeNameTaken(b: ChangeBuilder, name: string, exceptId?: EntityId): boolean {
  return b.all('cableType', (t) => t.name === name && t.id !== exceptId).length > 0;
}

export const createCableType: CableCommandFactories['createCableType'] = (input) => ({
  labelKey: 'commands.createCableType',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    if (state.cableTypes.size >= CableLimits.maxCableTypes) {
      return reject('commandErrors.cables.tooManyCableTypes');
    }
    const type: CableType = { ...input, id: generateId() };
    const shape = checkCableTypeShape(type);
    if (!shape.ok) return shape;
    if (cableTypeNameTaken(b, type.name)) {
      return reject('commandErrors.cables.duplicateTypeName', { name: type.name });
    }
    b.put('cableType', type);
    return ok(b.build());
  },
});

export const updateCableType: CableCommandFactories['updateCableType'] = (id, patch) => ({
  labelKey: 'commands.updateCableType',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const t = b.get('cableType', id);
    if (t === undefined) return reject('commandErrors.cables.unknownCableType', { id });
    const next: CableType = { ...t, ...patch, id };
    const shape = checkCableTypeShape(next);
    if (!shape.ok) return shape;
    if (cableTypeNameTaken(b, next.name, id)) {
      return reject('commandErrors.cables.duplicateTypeName', { name: next.name });
    }
    b.put('cableType', next);
    return ok(b.build());
  },
});

export const deleteCableType: CableCommandFactories['deleteCableType'] = (id) => ({
  labelKey: 'commands.deleteCableType',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    if (b.get('cableType', id) === undefined) {
      return reject('commandErrors.cables.unknownCableType', { id });
    }
    if (b.all('cable', (c) => c.cableTypeId === id).length > 0) {
      return reject('commandErrors.cables.typeInUse', { id });
    }
    b.remove('cableType', id);
    return ok(b.build());
  },
});

/** Alle Kabelbefehle gemäß Contract `CableCommandFactories` (cables.ts). */
export const cableCommandFactories: CableCommandFactories = {
  createCable,
  deleteCable,
  updateCable,
  applyCableType,
  addCores,
  updateCore,
  moveCores,
  deleteCores,
  assignCores,
  setWireCore,
  placeCableDefinition,
  createCableType,
  updateCableType,
  deleteCableType,
};

/**
 * Rückmeldung für die Oberfläche: Leitungen, die ein ChangeSet neu einer Ader zugeordnet hat (z. B. nach
 * `placeCableDefinition`, um „3 von 4 gekreuzten Leitungen zugeordnet“ zu melden), nach ID.
 */
export function assignedWireIds(changeSet: ChangeSet): EntityId[] {
  const out: EntityId[] = [];
  for (const c of changeSet.changes) {
    if (c.kind !== 'pageObject') continue;
    const after = c.after;
    if (after?.kind !== 'wire' || after.cableCoreId === undefined) continue;
    const before = c.before;
    if (before?.kind === 'wire' && before.cableCoreId === after.cableCoreId) continue;
    out.push(c.id);
  }
  return out.sort();
}
