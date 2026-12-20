import type { Cable, CableCore, CableType } from '../contracts/cables';
import type { EntityChange } from '../contracts/changes';
import type { EntityId, PageObject } from '../contracts/document';
import type {
  StripEntry,
  TerminalBridge,
  TerminalStrip,
  TerminalType,
} from '../contracts/terminals';

/**
 * Hilfsindizes für Klemmenleisten und Kabel (M5, `TerminalCableStateExtension`), inkrementell gepflegt
 * mit Strukturteilung wie `ModelIndex`/`WiringIndex`: unberührte Maps und Listen bleiben referenzgleich.
 *
 * Listen sind nach ID sortiert, außer `entriesByStrip` und `coresByCable` (nach `sortIndex`, dann ID).
 * Seitenreihenfolgen (Verwendungen, Kabeldefinitionslinien) entstehen erst beim Abruf.
 */
export interface TerminalCableIndex {
  readonly stripByDevice: ReadonlyMap<EntityId, EntityId>;
  readonly cableByDevice: ReadonlyMap<EntityId, EntityId>;
  readonly entriesByStrip: ReadonlyMap<EntityId, readonly EntityId[]>;
  readonly bridgesByStrip: ReadonlyMap<EntityId, readonly EntityId[]>;
  /** Eintrag → Symbolinstanzen mit einer Zuordnung darauf. */
  readonly instancesByEntry: ReadonlyMap<EntityId, readonly EntityId[]>;
  readonly coresByCable: ReadonlyMap<EntityId, readonly EntityId[]>;
  readonly wiresByCore: ReadonlyMap<EntityId, readonly EntityId[]>;
  /** Kabel-Device → Kabeldefinitionslinien. */
  readonly cableDefinitionsByDevice: ReadonlyMap<EntityId, readonly EntityId[]>;
  /** Klemmentyp → Einträge mit diesem Typ. */
  readonly entriesByType: ReadonlyMap<EntityId, readonly EntityId[]>;
  /** Kabeltyp → Kabel mit diesem Typ. */
  readonly cablesByType: ReadonlyMap<EntityId, readonly EntityId[]>;
  readonly terminalTypeByName: ReadonlyMap<string, EntityId>;
  readonly cableTypeByName: ReadonlyMap<string, EntityId>;
}

/** Entitäten, aus denen der Index entsteht. */
export interface TerminalCableMaps {
  readonly pageObjects: ReadonlyMap<EntityId, PageObject>;
  readonly terminalTypes: ReadonlyMap<EntityId, TerminalType>;
  readonly terminalStrips: ReadonlyMap<EntityId, TerminalStrip>;
  readonly stripEntries: ReadonlyMap<EntityId, StripEntry>;
  readonly terminalBridges: ReadonlyMap<EntityId, TerminalBridge>;
  readonly cableTypes: ReadonlyMap<EntityId, CableType>;
  readonly cables: ReadonlyMap<EntityId, Cable>;
  readonly cableCores: ReadonlyMap<EntityId, CableCore>;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Vergleich nach (`sortIndex`, `id`); unbekannte IDs zuletzt. */
export function bySortIndex(
  items: ReadonlyMap<EntityId, { readonly sortIndex: number }>,
): (a: EntityId, b: EntityId) => number {
  return (a, b) => {
    const sa = items.get(a)?.sortIndex ?? Number.MAX_SAFE_INTEGER;
    const sb = items.get(b)?.sortIndex ?? Number.MAX_SAFE_INTEGER;
    return sa - sb || cmp(a, b);
  };
}

/** Einträge, denen eine Symbolinstanz zugeordnet ist (ohne Doppelte). */
export function assignedEntryIds(o: PageObject | null): readonly EntityId[] {
  if (o?.kind !== 'symbol' || o.stripAssignments === undefined) return [];
  const out = new Set<EntityId>();
  for (const ref of Object.values(o.stripAssignments)) out.add(ref.entryId);
  return [...out];
}

// --- Beiträge je Entitätsart ---------------------------------------------------------------------

type MultiKey =
  | 'entriesByStrip'
  | 'bridgesByStrip'
  | 'instancesByEntry'
  | 'coresByCable'
  | 'wiresByCore'
  | 'cableDefinitionsByDevice'
  | 'entriesByType'
  | 'cablesByType';

type UniqueKey = 'stripByDevice' | 'cableByDevice' | 'terminalTypeByName' | 'cableTypeByName';

const MultiKeys: readonly MultiKey[] = [
  'entriesByStrip',
  'bridgesByStrip',
  'instancesByEntry',
  'coresByCable',
  'wiresByCore',
  'cableDefinitionsByDevice',
  'entriesByType',
  'cablesByType',
];
const UniqueKeys: readonly UniqueKey[] = [
  'stripByDevice',
  'cableByDevice',
  'terminalTypeByName',
  'cableTypeByName',
];

interface Contribution {
  readonly multi: readonly (readonly [MultiKey, string])[];
  readonly unique: readonly (readonly [UniqueKey, string])[];
}

const NONE: Contribution = { multi: [], unique: [] };

function contributionOf(change: Pick<EntityChange, 'kind'>, value: unknown): Contribution {
  if (value === null || value === undefined) return NONE;
  switch (change.kind) {
    case 'pageObject': {
      const o = value as PageObject;
      if (o.kind === 'symbol') {
        return {
          multi: assignedEntryIds(o).map((e) => ['instancesByEntry', e] as const),
          unique: [],
        };
      }
      if (o.kind === 'wire') {
        return o.cableCoreId === undefined
          ? NONE
          : { multi: [['wiresByCore', o.cableCoreId]], unique: [] };
      }
      if (o.kind === 'cableDefinition') {
        return { multi: [['cableDefinitionsByDevice', o.deviceId]], unique: [] };
      }
      return NONE;
    }
    case 'terminalType':
      return { multi: [], unique: [['terminalTypeByName', (value as TerminalType).name]] };
    case 'terminalStrip':
      return { multi: [], unique: [['stripByDevice', (value as TerminalStrip).deviceId]] };
    case 'stripEntry': {
      const e = value as StripEntry;
      const multi: (readonly [MultiKey, string])[] = [['entriesByStrip', e.stripId]];
      if (e.kind === 'terminal' && e.terminalTypeId !== null) {
        multi.push(['entriesByType', e.terminalTypeId]);
      }
      return { multi, unique: [] };
    }
    case 'terminalBridge':
      return { multi: [['bridgesByStrip', (value as TerminalBridge).stripId]], unique: [] };
    case 'cableType':
      return { multi: [], unique: [['cableTypeByName', (value as CableType).name]] };
    case 'cable': {
      const c = value as Cable;
      return {
        multi: c.cableTypeId === null ? [] : [['cablesByType', c.cableTypeId]],
        unique: [['cableByDevice', c.deviceId]],
      };
    }
    case 'cableCore':
      return { multi: [['coresByCable', (value as CableCore).cableId]], unique: [] };
    default:
      return NONE;
  }
}

const RelevantKinds: ReadonlySet<string> = new Set([
  'pageObject',
  'terminalType',
  'terminalStrip',
  'stripEntry',
  'terminalBridge',
  'cableType',
  'cable',
  'cableCore',
]);

/** Sortierung je Liste: nach `sortIndex` (Einträge, Adern) oder nach ID. */
function comparatorFor(
  key: MultiKey,
  maps: Pick<TerminalCableMaps, 'stripEntries' | 'cableCores'>,
): (a: EntityId, b: EntityId) => number {
  if (key === 'entriesByStrip') return bySortIndex(maps.stripEntries);
  if (key === 'coresByCable') return bySortIndex(maps.cableCores);
  return cmp;
}

function emptyIndex(): TerminalCableIndex {
  return {
    stripByDevice: new Map(),
    cableByDevice: new Map(),
    entriesByStrip: new Map(),
    bridgesByStrip: new Map(),
    instancesByEntry: new Map(),
    coresByCable: new Map(),
    wiresByCore: new Map(),
    cableDefinitionsByDevice: new Map(),
    entriesByType: new Map(),
    cablesByType: new Map(),
    terminalTypeByName: new Map(),
    cableTypeByName: new Map(),
  };
}

/** Baut den Index vollständig auf (Laden). */
export function buildTerminalCableIndex(maps: TerminalCableMaps): TerminalCableIndex {
  const changes: EntityChange[] = [];
  const add = <T>(kind: EntityChange['kind'], m: ReadonlyMap<EntityId, T>): void => {
    for (const [id, v] of m) changes.push({ kind, id, before: null, after: v } as EntityChange);
  };
  for (const [id, o] of maps.pageObjects) {
    if (o.kind === 'symbol' || o.kind === 'wire' || o.kind === 'cableDefinition') {
      changes.push({ kind: 'pageObject', id, before: null, after: o });
    }
  }
  add('terminalType', maps.terminalTypes);
  add('terminalStrip', maps.terminalStrips);
  add('stripEntry', maps.stripEntries);
  add('terminalBridge', maps.terminalBridges);
  add('cableType', maps.cableTypes);
  add('cable', maps.cables);
  add('cableCore', maps.cableCores);
  return updateTerminalCableIndex(emptyIndex(), changes, maps);
}

/**
 * Pflegt den Index inkrementell; ohne relevante Änderung bleibt `old` referenzgleich. `maps` ist der
 * NEUE Zustand (für die Sortierung nach `sortIndex`).
 */
export function updateTerminalCableIndex(
  old: TerminalCableIndex,
  changes: readonly EntityChange[],
  maps: Pick<TerminalCableMaps, 'stripEntries' | 'cableCores'>,
): TerminalCableIndex {
  // Je Liste: Schlüssel → (entfernte IDs, hinzugefügte IDs, Neusortierung nötig)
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
    if (!RelevantKinds.has(c.kind)) continue;
    const b = contributionOf(c, c.before);
    const a = contributionOf(c, c.after);
    if (b === NONE && a === NONE) continue;
    for (const [key, k] of b.multi) touch(key, k).remove.add(c.id);
    for (const [key, k] of a.multi) touch(key, k).add.add(c.id);
    for (const [key, k] of b.unique) uniq(key).remove.push([k, c.id]);
    for (const [key, k] of a.unique) uniq(key).add.push([k, c.id]);
    // Reihenfolge innerhalb einer Liste kann sich ohne Schlüsselwechsel ändern (`sortIndex`)
    if (c.kind === 'stripEntry' && c.before !== null && c.after !== null) {
      touch('entriesByStrip', c.after.stripId);
    }
    if (c.kind === 'cableCore' && c.before !== null && c.after !== null) {
      touch('coresByCable', c.after.cableId);
    }
  }
  if (touched.size === 0 && uniqueOps.size === 0) return old;

  const next: Record<string, unknown> = { ...old };
  for (const key of MultiKeys) {
    const t = touched.get(key);
    if (t === undefined) continue;
    const m = new Map(old[key]);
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
    const m = new Map(old[key]);
    for (const [k, id] of u.remove) if (m.get(k) === id) m.delete(k);
    for (const [k, id] of u.add) m.set(k, id);
    next[key] = m;
  }
  return next as unknown as TerminalCableIndex;
}
