import type { EntityChange } from '../contracts/changes';
import type { SymbolInstanceObject } from '../contracts/device';
import type { EntityId, PageObject } from '../contracts/document';
import type { BusNetwork, BusNode, PlcChannel, PlcModule, PlcStation } from '../contracts/plc';
import { bySortIndex } from './terminalCableIndex';

/**
 * Hilfsindizes für SPS und Bus (M7, `PlcStateExtension`), inkrementell gepflegt mit Strukturteilung wie
 * `ArticleIndex`: unberührte Maps und Listen bleiben referenzgleich.
 *
 * Listen sind nach ID sortiert, außer `modulesByStation` (nach Rack, Steckplatz, ID) und `channelsByModule`
 * (nach `sortIndex`, ID). Eindeutigkeits-Maps (`moduleByDevice`, `stationByName`, `networkByName`) erkennen
 * keine Doppelten; das prüft `plcReferences.ts`.
 */
export interface PlcIndex {
  readonly moduleByDevice: ReadonlyMap<EntityId, EntityId>;
  /** `stationKey(stationId)` → Baugruppen. */
  readonly modulesByStation: ReadonlyMap<string, readonly EntityId[]>;
  readonly channelsByModule: ReadonlyMap<EntityId, readonly EntityId[]>;
  /** Kanal → Symbolinstanzen mit einer Zuordnung darauf. */
  readonly instancesByChannel: ReadonlyMap<EntityId, readonly EntityId[]>;
  /** Steuerung → ihre dezentralen Stationen. */
  readonly stationsByController: ReadonlyMap<EntityId, readonly EntityId[]>;
  readonly nodesByNetwork: ReadonlyMap<EntityId, readonly EntityId[]>;
  readonly nodesByDevice: ReadonlyMap<EntityId, readonly EntityId[]>;
  readonly stationByName: ReadonlyMap<string, EntityId>;
  readonly networkByName: ReadonlyMap<string, EntityId>;
}

/** Entitäten, aus denen der Index entsteht. */
export interface PlcMaps {
  readonly plcStations: ReadonlyMap<EntityId, PlcStation>;
  readonly plcModules: ReadonlyMap<EntityId, PlcModule>;
  readonly plcChannels: ReadonlyMap<EntityId, PlcChannel>;
  readonly busNetworks: ReadonlyMap<EntityId, BusNetwork>;
  readonly busNodes: ReadonlyMap<EntityId, BusNode>;
  readonly pageObjects: ReadonlyMap<EntityId, PageObject>;
}

/** Schlüssel der Stationsliste; `null` = ohne Station. */
export function stationKey(stationId: EntityId | null): string {
  return stationId ?? '';
}

/** Kanäle, auf die eine Instanz verweist (je einmal, sortiert). */
export function assignedChannelIds(object: PageObject): readonly EntityId[] {
  if (object.kind !== 'symbol') return [];
  const assignments: SymbolInstanceObject['channelAssignments'] = object.channelAssignments;
  if (assignments === undefined) return [];
  return [...new Set(Object.values(assignments).map((r) => r.channelId))].sort();
}

type MultiKey =
  | 'modulesByStation'
  | 'channelsByModule'
  | 'instancesByChannel'
  | 'stationsByController'
  | 'nodesByNetwork'
  | 'nodesByDevice';
type UniqueKey = 'moduleByDevice' | 'stationByName' | 'networkByName';

const MultiKeys: readonly MultiKey[] = [
  'modulesByStation',
  'channelsByModule',
  'instancesByChannel',
  'stationsByController',
  'nodesByNetwork',
  'nodesByDevice',
];
const UniqueKeys: readonly UniqueKey[] = ['moduleByDevice', 'stationByName', 'networkByName'];

interface Contribution {
  readonly multi: readonly (readonly [MultiKey, string])[];
  readonly unique: readonly (readonly [UniqueKey, string])[];
}

const NONE: Contribution = { multi: [], unique: [] };

function contributionOf(kind: EntityChange['kind'], value: unknown): Contribution {
  if (value === null || value === undefined) return NONE;
  switch (kind) {
    case 'plcStation': {
      const s = value as PlcStation;
      return {
        multi: s.controllerId === null ? [] : [['stationsByController', s.controllerId]],
        unique: [['stationByName', s.name]],
      };
    }
    case 'plcModule': {
      const m = value as PlcModule;
      return {
        multi: [['modulesByStation', stationKey(m.stationId)]],
        unique: [['moduleByDevice', m.deviceId]],
      };
    }
    case 'plcChannel':
      return { multi: [['channelsByModule', (value as PlcChannel).moduleId]], unique: [] };
    case 'busNetwork':
      return { multi: [], unique: [['networkByName', (value as BusNetwork).name]] };
    case 'busNode': {
      const n = value as BusNode;
      return {
        multi: [
          ['nodesByNetwork', n.networkId],
          ['nodesByDevice', n.deviceId],
        ],
        unique: [],
      };
    }
    case 'pageObject': {
      const channels = assignedChannelIds(value as PageObject);
      if (channels.length === 0) return NONE;
      return { multi: channels.map((c) => ['instancesByChannel', c] as const), unique: [] };
    }
    default:
      return NONE;
  }
}

const cmpId = (a: EntityId, b: EntityId): number => (a < b ? -1 : a > b ? 1 : 0);

type SortMaps = Pick<PlcMaps, 'plcModules' | 'plcChannels'>;

function comparatorFor(key: MultiKey, maps: SortMaps): (a: EntityId, b: EntityId) => number {
  if (key === 'channelsByModule') return bySortIndex(maps.plcChannels);
  if (key === 'modulesByStation') {
    return (a, b) => {
      const ma = maps.plcModules.get(a);
      const mb = maps.plcModules.get(b);
      return (
        (ma?.rack ?? 0) - (mb?.rack ?? 0) || (ma?.slot ?? 0) - (mb?.slot ?? 0) || cmpId(a, b)
      );
    };
  }
  return cmpId;
}

function emptyIndex(): PlcIndex {
  return {
    moduleByDevice: new Map(),
    modulesByStation: new Map(),
    channelsByModule: new Map(),
    instancesByChannel: new Map(),
    stationsByController: new Map(),
    nodesByNetwork: new Map(),
    nodesByDevice: new Map(),
    stationByName: new Map(),
    networkByName: new Map(),
  };
}

/** Baut den Index vollständig auf (Laden). */
export function buildPlcIndex(maps: PlcMaps): PlcIndex {
  const changes: EntityChange[] = [];
  const add = <T>(kind: EntityChange['kind'], m: ReadonlyMap<EntityId, T>): void => {
    for (const [id, v] of m) changes.push({ kind, id, before: null, after: v } as EntityChange);
  };
  add('plcStation', maps.plcStations);
  add('plcModule', maps.plcModules);
  add('plcChannel', maps.plcChannels);
  add('busNetwork', maps.busNetworks);
  add('busNode', maps.busNodes);
  add('pageObject', maps.pageObjects);
  return updatePlcIndex(emptyIndex(), changes, maps);
}

/**
 * Pflegt den Index inkrementell; ohne relevante Änderung bleibt `old` referenzgleich. `maps` ist der
 * NEUE Zustand (für die Sortierung).
 */
export function updatePlcIndex(
  old: PlcIndex,
  changes: readonly EntityChange[],
  maps: SortMaps,
): PlcIndex {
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
  return next as unknown as PlcIndex;
}
