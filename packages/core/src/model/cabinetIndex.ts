import type {
  Cabinet,
  CabinetDuct,
  CabinetPlacement,
  CabinetRail,
  CabinetSurface,
} from '../contracts/cabinet';
import type { EntityChange } from '../contracts/changes';
import type { EntityId, PageObject } from '../contracts/document';
import { bySortIndex } from './terminalCableIndex';

/**
 * Hilfsindizes für den Schaltschrankaufbau (M8, `CabinetStateExtension`), inkrementell gepflegt mit
 * Strukturteilung wie `PlcIndex`: unberührte Maps und Listen bleiben referenzgleich.
 *
 * Listen sind nach ID sortiert, außer `surfacesByCabinet` (nach `sortIndex`, ID) und `placementsByRail` (nach
 * `offset`, ID). Eindeutigkeits-Maps erkennen keine Doppelten; das prüft `cabinetReferences.ts`.
 */
export interface CabinetIndex {
  /** `locationKey(locationNodeId)` → Schrank. */
  readonly cabinetByLocation: ReadonlyMap<string, EntityId>;
  readonly cabinetByName: ReadonlyMap<string, EntityId>;
  readonly surfacesByCabinet: ReadonlyMap<EntityId, readonly EntityId[]>;
  readonly railsBySurface: ReadonlyMap<EntityId, readonly EntityId[]>;
  readonly ductsBySurface: ReadonlyMap<EntityId, readonly EntityId[]>;
  readonly placementsByRail: ReadonlyMap<EntityId, readonly EntityId[]>;
  /** Nur direkt auf der Fläche montierte Bauteile. */
  readonly placementsBySurface: ReadonlyMap<EntityId, readonly EntityId[]>;
  readonly placementByDevice: ReadonlyMap<EntityId, EntityId>;
  /** Fläche → Seitenobjekte `cabinetView` (Seitenreihenfolge entsteht beim Abruf). */
  readonly viewsBySurface: ReadonlyMap<EntityId, readonly EntityId[]>;
}

/** Entitäten, aus denen der Index entsteht. */
export interface CabinetMaps {
  readonly cabinets: ReadonlyMap<EntityId, Cabinet>;
  readonly cabinetSurfaces: ReadonlyMap<EntityId, CabinetSurface>;
  readonly cabinetRails: ReadonlyMap<EntityId, CabinetRail>;
  readonly cabinetDucts: ReadonlyMap<EntityId, CabinetDuct>;
  readonly cabinetPlacements: ReadonlyMap<EntityId, CabinetPlacement>;
  readonly pageObjects: ReadonlyMap<EntityId, PageObject>;
}

/** Schlüssel des Orts eines Schranks; `null` = ohne Ort. */
export function locationKey(locationNodeId: EntityId | null): string {
  return locationNodeId ?? '';
}

type MultiKey =
  | 'surfacesByCabinet'
  | 'railsBySurface'
  | 'ductsBySurface'
  | 'placementsByRail'
  | 'placementsBySurface'
  | 'viewsBySurface';
type UniqueKey = 'cabinetByLocation' | 'cabinetByName' | 'placementByDevice';

const MultiKeys: readonly MultiKey[] = [
  'surfacesByCabinet',
  'railsBySurface',
  'ductsBySurface',
  'placementsByRail',
  'placementsBySurface',
  'viewsBySurface',
];
const UniqueKeys: readonly UniqueKey[] = [
  'cabinetByLocation',
  'cabinetByName',
  'placementByDevice',
];

interface Contribution {
  readonly multi: readonly (readonly [MultiKey, string])[];
  readonly unique: readonly (readonly [UniqueKey, string])[];
}

const NONE: Contribution = { multi: [], unique: [] };

function contributionOf(kind: EntityChange['kind'], value: unknown): Contribution {
  if (value === null || value === undefined) return NONE;
  switch (kind) {
    case 'cabinet': {
      const c = value as Cabinet;
      return {
        multi: [],
        unique: [
          ['cabinetByLocation', locationKey(c.locationNodeId)],
          ['cabinetByName', c.name],
        ],
      };
    }
    case 'cabinetSurface':
      return { multi: [['surfacesByCabinet', (value as CabinetSurface).cabinetId]], unique: [] };
    case 'cabinetRail':
      return { multi: [['railsBySurface', (value as CabinetRail).surfaceId]], unique: [] };
    case 'cabinetDuct':
      return { multi: [['ductsBySurface', (value as CabinetDuct).surfaceId]], unique: [] };
    case 'cabinetPlacement': {
      const p = value as CabinetPlacement;
      const multi: [MultiKey, string][] = [];
      if (p.mount.type === 'rail') multi.push(['placementsByRail', p.mount.railId]);
      if (p.mount.type === 'surface') multi.push(['placementsBySurface', p.mount.surfaceId]);
      return { multi, unique: [['placementByDevice', p.deviceId]] };
    }
    case 'pageObject': {
      const o = value as PageObject;
      if (o.kind !== 'cabinetView') return NONE;
      return { multi: [['viewsBySurface', o.surfaceId]], unique: [] };
    }
    default:
      return NONE;
  }
}

const cmpId = (a: EntityId, b: EntityId): number => (a < b ? -1 : a > b ? 1 : 0);

type SortMaps = Pick<CabinetMaps, 'cabinetSurfaces' | 'cabinetPlacements'>;

function comparatorFor(key: MultiKey, maps: SortMaps): (a: EntityId, b: EntityId) => number {
  if (key === 'surfacesByCabinet') return bySortIndex(maps.cabinetSurfaces);
  if (key === 'placementsByRail') {
    const offset = (id: EntityId): number => {
      const mount = maps.cabinetPlacements.get(id)?.mount;
      return mount?.type === 'rail' ? mount.offset : 0;
    };
    return (a, b) => offset(a) - offset(b) || cmpId(a, b);
  }
  return cmpId;
}

function emptyIndex(): CabinetIndex {
  return {
    cabinetByLocation: new Map(),
    cabinetByName: new Map(),
    surfacesByCabinet: new Map(),
    railsBySurface: new Map(),
    ductsBySurface: new Map(),
    placementsByRail: new Map(),
    placementsBySurface: new Map(),
    placementByDevice: new Map(),
    viewsBySurface: new Map(),
  };
}

/** Baut den Index vollständig auf (Laden). */
export function buildCabinetIndex(maps: CabinetMaps): CabinetIndex {
  const changes: EntityChange[] = [];
  const add = <T>(kind: EntityChange['kind'], m: ReadonlyMap<EntityId, T>): void => {
    for (const [id, v] of m) changes.push({ kind, id, before: null, after: v } as EntityChange);
  };
  add('cabinet', maps.cabinets);
  add('cabinetSurface', maps.cabinetSurfaces);
  add('cabinetRail', maps.cabinetRails);
  add('cabinetDuct', maps.cabinetDucts);
  add('cabinetPlacement', maps.cabinetPlacements);
  add('pageObject', maps.pageObjects);
  return updateCabinetIndex(emptyIndex(), changes, maps);
}

/**
 * Pflegt den Index inkrementell; ohne relevante Änderung bleibt `old` referenzgleich. `maps` ist der NEUE
 * Zustand (für die Sortierung).
 */
export function updateCabinetIndex(
  old: CabinetIndex,
  changes: readonly EntityChange[],
  maps: SortMaps,
): CabinetIndex {
  const touched = new Map<MultiKey, Map<string, { remove: Set<EntityId>; add: Set<EntityId> }>>();
  const uniqueOps = new Map<
    UniqueKey,
    { remove: [string, EntityId][]; add: [string, EntityId][] }
  >();
  const touch = (key: MultiKey, k: string) => {
    let m = touched.get(key);
    if (m === undefined) {
      m = new Map();
      touched.set(key, m);
    }
    let t = m.get(k);
    if (t === undefined) {
      t = { remove: new Set(), add: new Set() };
      m.set(k, t);
    }
    return t;
  };
  const uniq = (key: UniqueKey) => {
    let u = uniqueOps.get(key);
    if (u === undefined) {
      u = { remove: [], add: [] };
      uniqueOps.set(key, u);
    }
    return u;
  };

  for (const c of changes) {
    const b = contributionOf(c.kind, c.before);
    const a = contributionOf(c.kind, c.after);
    for (const [key, k] of b.multi) touch(key, k).remove.add(c.id);
    for (const [key, k] of a.multi) touch(key, k).add.add(c.id);
    for (const [key, k] of b.unique) uniq(key).remove.push([k, c.id]);
    for (const [key, k] of a.unique) uniq(key).add.push([k, c.id]);
  }
  if (touched.size === 0 && uniqueOps.size === 0) return old;

  const next: Record<string, unknown> = { ...old };
  for (const key of MultiKeys) {
    const t = touched.get(key);
    if (t === undefined) continue;
    const m = new Map<string, readonly EntityId[]>(old[key]);
    const compare = comparatorFor(key, maps);
    for (const [k, ops] of t) {
      const list = (m.get(k) ?? []).filter((id) => !ops.remove.has(id) || ops.add.has(id));
      const present = new Set(list);
      for (const id of ops.add) if (!present.has(id)) list.push(id);
      list.sort(compare);
      if (list.length === 0) m.delete(k);
      else m.set(k, list);
    }
    next[key] = m;
  }
  for (const key of UniqueKeys) {
    const u = uniqueOps.get(key);
    if (u === undefined) continue;
    const m = new Map<string, EntityId>(old[key]);
    for (const [k, id] of u.remove) if (m.get(k) === id) m.delete(k);
    for (const [k, id] of u.add) m.set(k, id);
    next[key] = m;
  }
  return next as unknown as CabinetIndex;
}
