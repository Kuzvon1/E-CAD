import type { Cable } from '../contracts/cables';
import {
  CabinetLimits,
  type Cabinet,
  type CabinetDuct,
  type CabinetPlacement,
  type CabinetRail,
  type CabinetSurface,
  type CabinetViewObject,
} from '../contracts/cabinet';
import type { EntityChange, EntityKind, EntityTypeMap } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { Device } from '../contracts/device';
import type { EntityId, PageObject, StructureNode } from '../contracts/document';
import { locationKey, type CabinetIndex, type CabinetMaps } from './cabinetIndex';
import { ValidationFailure } from './primitives';
import type { TerminalCableIndex } from './terminalCableIndex';

/**
 * Referenzen und Invarianten des Schaltschrankaufbaus (ADR 0045, 0050), beim Schreiben (Ende eines ChangeSets,
 * nur betroffene Entitäten) UND beim Laden (alles), über dieselben Funktionen gegen eine Sicht `CabinetView`.
 * Überlappungen und falsche Orte sind Befunde der Regelprüfung, keine Invarianten.
 */

/** Beziehungen „Schlüssel → Entitäten“ der Sicht. */
interface Groups {
  cabinetsByName: Cabinet;
  cabinetsByLocation: Cabinet;
  surfacesByCabinet: CabinetSurface;
  railsBySurface: CabinetRail;
  ductsBySurface: CabinetDuct;
  placementsByRail: CabinetPlacement;
  placementsBySurface: CabinetPlacement;
  placementsByDevice: CabinetPlacement;
  viewsBySurface: PageObject;
  cablesByDevice: Cable;
}
type GroupName = keyof Groups;

const GroupDefinitions: {
  readonly [G in GroupName]: {
    readonly kind: EntityKind;
    readonly keys: (value: Groups[G]) => readonly string[];
  };
} = {
  cabinetsByName: { kind: 'cabinet', keys: (c) => [c.name] },
  cabinetsByLocation: { kind: 'cabinet', keys: (c) => [locationKey(c.locationNodeId)] },
  surfacesByCabinet: { kind: 'cabinetSurface', keys: (s) => [s.cabinetId] },
  railsBySurface: { kind: 'cabinetRail', keys: (r) => [r.surfaceId] },
  ductsBySurface: { kind: 'cabinetDuct', keys: (d) => [d.surfaceId] },
  placementsByRail: {
    kind: 'cabinetPlacement',
    keys: (p) => (p.mount.type === 'rail' ? [p.mount.railId] : []),
  },
  placementsBySurface: {
    kind: 'cabinetPlacement',
    keys: (p) => (p.mount.type === 'surface' ? [p.mount.surfaceId] : []),
  },
  placementsByDevice: { kind: 'cabinetPlacement', keys: (p) => [p.deviceId] },
  viewsBySurface: {
    kind: 'pageObject',
    keys: (o) => (o.kind === 'cabinetView' ? [o.surfaceId] : []),
  },
  cablesByDevice: { kind: 'cable', keys: (c) => [c.deviceId] },
};

export interface CabinetView {
  structureNode(id: EntityId): StructureNode | undefined;
  device(id: EntityId): Device | undefined;
  cabinet(id: EntityId): Cabinet | undefined;
  surface(id: EntityId): CabinetSurface | undefined;
  rail(id: EntityId): CabinetRail | undefined;
  group<G extends GroupName>(name: G, key: string): readonly Groups[G][];
}

function fail(reason: string, field: string): never {
  throw new ValidationFailure(reason, field);
}

// --- Prüfungen -----------------------------------------------------------------------------------

/** Schrank: Ort ist ein Ortsknoten, Name und Ort (auch `null`) eindeutig. */
export function checkCabinetReferences(cabinet: Cabinet, view: CabinetView): void {
  if (
    cabinet.locationNodeId !== null &&
    view.structureNode(cabinet.locationNodeId)?.aspect !== 'location'
  ) {
    fail('unknownReference', 'cabinet.locationNodeId');
  }
  if (view.group('cabinetsByName', cabinet.name).length > 1) fail('nameInUse', 'cabinet.name');
  if (view.group('cabinetsByLocation', locationKey(cabinet.locationNodeId)).length > 1) {
    fail('locationInUse', 'cabinet.locationNodeId');
  }
}

/** Flächen eines (ggf. gelöschten) Schranks: Anzahl und Namen. */
export function checkCabinetContents(cabinetId: EntityId, view: CabinetView): void {
  const surfaces = view.group('surfacesByCabinet', cabinetId);
  if (view.cabinet(cabinetId) === undefined) {
    if (surfaces.length > 0) fail('inUse', 'cabinet');
    return;
  }
  if (surfaces.length > CabinetLimits.maxSurfacesPerCabinet) fail('tooMany', 'cabinetSurface');
  checkUniqueNames(surfaces, 'cabinetSurface.name');
}

function checkUniqueNames(items: readonly { readonly name: string }[], field: string): void {
  const names = new Set<string>();
  for (const item of items) {
    if (names.has(item.name)) fail('nameInUse', field);
    names.add(item.name);
  }
}

export function checkSurfaceReferences(surface: CabinetSurface, view: CabinetView): void {
  if (view.cabinet(surface.cabinetId) === undefined) {
    fail('unknownReference', 'cabinetSurface.cabinetId');
  }
}

/** Inhalt einer (ggf. gelöschten) Fläche: Schienen, Kanäle, direkte Platzierungen, Ansichten. */
export function checkSurfaceContents(surfaceId: EntityId, view: CabinetView): void {
  const rails = view.group('railsBySurface', surfaceId);
  const ducts = view.group('ductsBySurface', surfaceId);
  if (view.surface(surfaceId) === undefined) {
    if (rails.length > 0 || ducts.length > 0) fail('inUse', 'cabinetSurface');
    if (view.group('placementsBySurface', surfaceId).length > 0) fail('inUse', 'cabinetSurface');
    if (view.group('viewsBySurface', surfaceId).length > 0) fail('inUse', 'cabinetSurface');
    return;
  }
  if (rails.length > CabinetLimits.maxRailsPerSurface) fail('tooMany', 'cabinetRail');
  if (ducts.length > CabinetLimits.maxDuctsPerSurface) fail('tooMany', 'cabinetDuct');
  checkUniqueNames(rails, 'cabinetRail.name');
  checkUniqueNames(ducts, 'cabinetDuct.name');
}

/** Schiene oder Kanal: Fläche existiert. */
export function checkPartSurface(surfaceId: EntityId, view: CabinetView, field: string): void {
  if (view.surface(surfaceId) === undefined) fail('unknownReference', field);
}

/** Gelöschte Schiene: keine Platzierung mehr darauf. */
export function checkRailUsage(railId: EntityId, view: CabinetView): void {
  if (view.rail(railId) !== undefined) return;
  if (view.group('placementsByRail', railId).length > 0) fail('inUse', 'cabinetRail');
}

/** Platzierung: Device existiert, ist kein Kabel, ist nur einmal platziert; Ziel existiert. */
export function checkPlacementReferences(placement: CabinetPlacement, view: CabinetView): void {
  if (view.device(placement.deviceId) === undefined) {
    fail('unknownReference', 'cabinetPlacement.deviceId');
  }
  if (view.group('placementsByDevice', placement.deviceId).length > 1) {
    fail('alreadyPlaced', 'cabinetPlacement.deviceId');
  }
  if (view.group('cablesByDevice', placement.deviceId).length > 0) {
    fail('deviceIsCable', 'cabinetPlacement.deviceId');
  }
  const mount = placement.mount;
  if (mount.type === 'rail' && view.rail(mount.railId) === undefined) {
    fail('unknownReference', 'cabinetPlacement.mount.railId');
  }
  if (mount.type === 'surface' && view.surface(mount.surfaceId) === undefined) {
    fail('unknownReference', 'cabinetPlacement.mount.surfaceId');
  }
}

export function checkViewReferences(object: CabinetViewObject, view: CabinetView): void {
  if (view.surface(object.surfaceId) === undefined) {
    fail('unknownReference', 'pageObject.surfaceId');
  }
}

// --- Laden ---------------------------------------------------------------------------------------

/** Entitäten, aus denen eine vollständige Sicht entsteht (Laden). */
export interface CabinetParts extends CabinetMaps {
  readonly structureNodes: ReadonlyMap<EntityId, StructureNode>;
  readonly devices: ReadonlyMap<EntityId, Device>;
  readonly cables: ReadonlyMap<EntityId, Cable>;
}

/** Sicht auf einen vollständigen Zustand; Beziehungen entstehen beim ersten Zugriff. */
export function createCabinetPartsView(parts: CabinetParts): CabinetView {
  const sources: Readonly<Record<GroupName, ReadonlyMap<EntityId, unknown>>> = {
    cabinetsByName: parts.cabinets,
    cabinetsByLocation: parts.cabinets,
    surfacesByCabinet: parts.cabinetSurfaces,
    railsBySurface: parts.cabinetRails,
    ductsBySurface: parts.cabinetDucts,
    placementsByRail: parts.cabinetPlacements,
    placementsBySurface: parts.cabinetPlacements,
    placementsByDevice: parts.cabinetPlacements,
    viewsBySurface: parts.pageObjects,
    cablesByDevice: parts.cables,
  };
  const memo = new Map<GroupName, Map<string, unknown[]>>();
  return {
    structureNode: (id) => parts.structureNodes.get(id),
    device: (id) => parts.devices.get(id),
    cabinet: (id) => parts.cabinets.get(id),
    surface: (id) => parts.cabinetSurfaces.get(id),
    rail: (id) => parts.cabinetRails.get(id),
    group<G extends GroupName>(name: G, key: string): readonly Groups[G][] {
      let groups = memo.get(name);
      if (groups === undefined) {
        groups = new Map();
        memo.set(name, groups);
        const keys = GroupDefinitions[name].keys;
        for (const value of sources[name].values()) {
          for (const k of keys(value as Groups[G])) {
            const list = groups.get(k);
            if (list === undefined) groups.set(k, [value]);
            else list.push(value);
          }
        }
      }
      return (groups.get(key) ?? []) as Groups[G][];
    },
  };
}

/** Vollständige Prüfung beim Laden. */
export function checkAllCabinet(parts: CabinetParts, index: CabinetIndex): void {
  if (parts.cabinets.size > CabinetLimits.maxCabinets) fail('tooMany', 'cabinets');
  const view = createCabinetPartsView(parts);
  for (const c of parts.cabinets.values()) {
    checkCabinetReferences(c, view);
    checkCabinetContents(c.id, view);
  }
  for (const s of parts.cabinetSurfaces.values()) {
    checkSurfaceReferences(s, view);
    checkSurfaceContents(s.id, view);
  }
  for (const r of parts.cabinetRails.values()) {
    checkPartSurface(r.surfaceId, view, 'cabinetRail.surfaceId');
  }
  for (const d of parts.cabinetDucts.values()) {
    checkPartSurface(d.surfaceId, view, 'cabinetDuct.surfaceId');
  }
  for (const p of parts.cabinetPlacements.values()) checkPlacementReferences(p, view);
  for (const ids of index.viewsBySurface.values()) {
    for (const objectId of ids) {
      const o = parts.pageObjects.get(objectId);
      if (o?.kind === 'cabinetView') checkViewReferences(o, view);
    }
  }
}

// --- Prüfung am Ende eines ChangeSets -------------------------------------------------------------

type FinalOf = <K extends EntityKind>(kind: K, id: string) => EntityTypeMap[K] | undefined;
type ByKind = Readonly<Record<EntityKind, ReadonlyMap<string, EntityChange>>>;

/** Sicht auf den Endzustand: Bestand aus den Indizes plus im ChangeSet geschriebene Entitäten. */
function createChangeView(
  index: CabinetIndex,
  terminal: TerminalCableIndex,
  byKind: ByKind,
  finalOf: FinalOf,
): CabinetView {
  const one = (id: EntityId | undefined): readonly EntityId[] => (id === undefined ? [] : [id]);
  const existing: Readonly<Record<GroupName, (key: string) => readonly EntityId[]>> = {
    cabinetsByName: (k) => one(index.cabinetByName.get(k)),
    cabinetsByLocation: (k) => one(index.cabinetByLocation.get(k)),
    surfacesByCabinet: (k) => index.surfacesByCabinet.get(k) ?? [],
    railsBySurface: (k) => index.railsBySurface.get(k) ?? [],
    ductsBySurface: (k) => index.ductsBySurface.get(k) ?? [],
    placementsByRail: (k) => index.placementsByRail.get(k) ?? [],
    placementsBySurface: (k) => index.placementsBySurface.get(k) ?? [],
    placementsByDevice: (k) => one(index.placementByDevice.get(k)),
    viewsBySurface: (k) => index.viewsBySurface.get(k) ?? [],
    cablesByDevice: (k) => one(terminal.cableByDevice.get(k)),
  };
  /** Im Set geschriebene Entitäten je Beziehung und Schlüssel (Nachher-Zustand). */
  const memo = new Map<GroupName, Map<string, EntityId[]>>();
  const changed = (name: GroupName): Map<string, EntityId[]> => {
    let groups = memo.get(name);
    if (groups !== undefined) return groups;
    groups = new Map();
    memo.set(name, groups);
    const { kind } = GroupDefinitions[name];
    const keys = GroupDefinitions[name].keys as (value: unknown) => readonly string[];
    for (const c of byKind[kind].values()) {
      if (c.after === null) continue;
      for (const k of keys(c.after)) {
        const list = groups.get(k);
        if (list === undefined) groups.set(k, [c.id]);
        else list.push(c.id);
      }
    }
    return groups;
  };
  return {
    structureNode: (id) => finalOf('structureNode', id),
    device: (id) => finalOf('device', id),
    cabinet: (id) => finalOf('cabinet', id),
    surface: (id) => finalOf('cabinetSurface', id),
    rail: (id) => finalOf('cabinetRail', id),
    group<G extends GroupName>(name: G, key: string): readonly Groups[G][] {
      const { kind, keys } = GroupDefinitions[name];
      const ids = new Set<EntityId>(existing[name](key));
      for (const id of changed(name).get(key) ?? []) ids.add(id);
      const out: Groups[G][] = [];
      for (const id of ids) {
        const value = finalOf(kind, id) as Groups[G] | undefined;
        if (value !== undefined && keys(value).includes(key)) out.push(value);
      }
      return out;
    },
  };
}

/** Prüft die Invarianten der vom ChangeSet betroffenen Entitäten gegen den Endzustand. */
export function checkCabinetChanges(
  state: DocumentState,
  index: CabinetIndex,
  terminal: TerminalCableIndex,
  byKind: ByKind,
  finalOf: FinalOf,
  changeIndex: (kind: EntityKind, id: string) => number,
  mark: (index: number, kind: string) => void,
): void {
  const view = createChangeView(index, terminal, byKind, finalOf);
  // Jede Prüfung nur einmal, mit der auslösenden Änderung für die Fehlermeldung
  const done = new Set<string>();
  let source: EntityChange | undefined;
  const run = (set: string, id: EntityId, check: () => void): void => {
    const key = `${set}\u0000${id}`;
    if (done.has(key) || source === undefined) return;
    done.add(key);
    mark(changeIndex(source.kind, source.id), source.kind);
    check();
  };
  interface Change<K extends EntityKind> {
    id: EntityId;
    before: EntityTypeMap[K] | null;
    after: EntityTypeMap[K] | null;
  }
  const each = <K extends EntityKind>(kind: K, check: (c: Change<K>) => void): void => {
    for (const c of byKind[kind].values()) {
      source = c;
      check(c as unknown as Change<K>);
    }
  };
  const surfaceContents = (surfaceId: EntityId): void => {
    run('surfaceContents', surfaceId, () => {
      checkSurfaceContents(surfaceId, view);
    });
  };
  const cabinetContents = (cabinetId: EntityId): void => {
    run('cabinetContents', cabinetId, () => {
      checkCabinetContents(cabinetId, view);
    });
  };

  each('cabinet', ({ id, after }) => {
    if (after !== null) {
      run('cabinet', id, () => {
        checkCabinetReferences(after, view);
      });
    }
    cabinetContents(id);
  });
  each('cabinetSurface', ({ id, before, after }) => {
    if (after !== null) {
      run('surface', id, () => {
        checkSurfaceReferences(after, view);
      });
      cabinetContents(after.cabinetId);
    }
    if (before !== null) cabinetContents(before.cabinetId);
    surfaceContents(id);
  });
  each('cabinetRail', ({ id, before, after }) => {
    if (after !== null) {
      run('rail', id, () => {
        checkPartSurface(after.surfaceId, view, 'cabinetRail.surfaceId');
      });
      surfaceContents(after.surfaceId);
    }
    if (before !== null) surfaceContents(before.surfaceId);
    run('railUsage', id, () => {
      checkRailUsage(id, view);
    });
  });
  each('cabinetDuct', ({ id, before, after }) => {
    if (after !== null) {
      run('duct', id, () => {
        checkPartSurface(after.surfaceId, view, 'cabinetDuct.surfaceId');
      });
      surfaceContents(after.surfaceId);
    }
    if (before !== null) surfaceContents(before.surfaceId);
  });
  each('cabinetPlacement', ({ id, after }) => {
    if (after === null) return;
    run('placement', id, () => {
      checkPlacementReferences(after, view);
    });
  });
  each('pageObject', ({ id, after }) => {
    if (after?.kind !== 'cabinetView') return;
    run('view', id, () => {
      checkViewReferences(after, view);
    });
  });
  // Gelöschtes Device bzw. neues Kabel an einem platzierten Device
  each('device', ({ id, after }) => {
    if (after !== null) return;
    run('deviceUsage', id, () => {
      if (view.group('placementsByDevice', id).length > 0) fail('inUse', 'device');
    });
  });
  each('cable', ({ after }) => {
    if (after === null) return;
    run('cableOwner', after.deviceId, () => {
      if (view.group('placementsByDevice', after.deviceId).length > 0) {
        fail('deviceIsCable', 'device');
      }
    });
  });
  // Gelöschter oder umgehängter Ortsknoten mit Schrank
  each('structureNode', ({ id, after }) => {
    if (after?.aspect === 'location') return;
    run('location', id, () => {
      if (view.group('cabinetsByLocation', id).length > 0) fail('inUse', 'structureNode');
    });
  });

  if (byKind.cabinet.size > 0) {
    let delta = 0;
    for (const c of byKind.cabinet.values()) {
      delta += (c.after === null ? 0 : 1) - (c.before === null ? 0 : 1);
    }
    if (state.cabinets.size + delta > CabinetLimits.maxCabinets) fail('tooMany', 'cabinet');
  }
  mark(-1, '');
}
