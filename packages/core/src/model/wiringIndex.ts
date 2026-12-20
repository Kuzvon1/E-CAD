import type { EntityChange } from '../contracts/changes';
import type { EntityId, PageObject } from '../contracts/document';
import type { PotentialDefinition } from '../contracts/wiring';

/**
 * Hilfsindizes für Leitungen, Verbinder und Potenziale (ADR 0018), inkrementell gepflegt mit
 * Strukturteilung wie `ModelIndex`: unberührte Maps und Listen bleiben referenzgleich.
 * Listen sind nach ID sortiert; die Seitenreihenfolge entsteht beim Abruf.
 */
export interface WiringIndex {
  /** Ziel-Objekt-ID (Symbolinstanz, Knoten, Verbinder) → Leitungen mit `from`/`to` darauf. */
  readonly attached: ReadonlyMap<EntityId, readonly EntityId[]>;
  /** Potenzial-ID → Potenzialverbinder. */
  readonly connectorsByPotential: ReadonlyMap<EntityId, readonly EntityId[]>;
  /** Bezeichnung → Unterbrechungsstellen. */
  readonly continuationsByName: ReadonlyMap<string, readonly EntityId[]>;
  /** Potenzialname → Potenzial-ID. */
  readonly potentialByName: ReadonlyMap<string, EntityId>;
  /** Seite → Anzahl Leitungen (Grenze `WireLimits.maxWiresPerPage`). */
  readonly wiresPerPage: ReadonlyMap<EntityId, number>;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Ziel-IDs der Anker einer Leitung (ohne Doppelte). */
export function wireTargets(o: PageObject): EntityId[] {
  if (o.kind !== 'wire') return [];
  const out: EntityId[] = [];
  if (o.from.type !== 'free') out.push(o.from.objectId);
  if (o.to.type !== 'free' && !out.includes(o.to.objectId)) out.push(o.to.objectId);
  return out;
}

export function buildWiringIndex(
  objects: ReadonlyMap<EntityId, PageObject>,
  potentials: ReadonlyMap<EntityId, PotentialDefinition>,
): WiringIndex {
  const attached = new Map<EntityId, EntityId[]>();
  const connectorsByPotential = new Map<EntityId, EntityId[]>();
  const continuationsByName = new Map<string, EntityId[]>();
  const wiresPerPage = new Map<EntityId, number>();
  const push = (m: Map<string, EntityId[]>, key: string, id: EntityId): void => {
    const list = m.get(key);
    if (list === undefined) m.set(key, [id]);
    else list.push(id);
  };
  for (const o of objects.values()) {
    if (o.kind === 'wire') {
      for (const t of wireTargets(o)) push(attached, t, o.id);
      wiresPerPage.set(o.pageId, (wiresPerPage.get(o.pageId) ?? 0) + 1);
    } else if (o.kind === 'potentialConnector') {
      push(connectorsByPotential, o.potentialId, o.id);
    } else if (o.kind === 'continuation') {
      push(continuationsByName, o.name, o.id);
    }
  }
  for (const m of [attached, connectorsByPotential, continuationsByName]) {
    for (const list of m.values()) list.sort(cmp);
  }
  const potentialByName = new Map<string, EntityId>();
  for (const p of potentials.values()) potentialByName.set(p.name, p.id);
  return { attached, connectorsByPotential, continuationsByName, potentialByName, wiresPerPage };
}

interface Contribution {
  readonly attached: readonly EntityId[];
  readonly potential: EntityId | null;
  readonly continuation: string | null;
  readonly wirePage: EntityId | null;
}

function contributionOf(o: PageObject | null): Contribution | null {
  if (o === null) return null;
  switch (o.kind) {
    case 'wire':
      return { attached: wireTargets(o), potential: null, continuation: null, wirePage: o.pageId };
    case 'potentialConnector':
      return { attached: [], potential: o.potentialId, continuation: null, wirePage: null };
    case 'continuation':
      return { attached: [], potential: null, continuation: o.name, wirePage: null };
    default:
      return null;
  }
}

function insertSorted(list: readonly EntityId[], id: EntityId): EntityId[] {
  const out = list.slice();
  let lo = 0;
  let hi = out.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const m = out[mid];
    if (m !== undefined && m < id) lo = mid + 1;
    else hi = mid;
  }
  if (out[lo] !== id) out.splice(lo, 0, id);
  return out;
}

/** Pflegt den Index inkrementell; ohne relevante Änderung bleibt `old` referenzgleich. */
export function updateWiringIndex(old: WiringIndex, changes: readonly EntityChange[]): WiringIndex {
  // Kopien entstehen erst bei Bedarf (copy-on-write); in einem Objekt, damit die Closures sie setzen.
  const w: {
    attached: Map<EntityId, readonly EntityId[]> | null;
    byPotential: Map<EntityId, readonly EntityId[]> | null;
    byName: Map<string, readonly EntityId[]> | null;
    potentialByName: Map<string, EntityId> | null;
    perPage: Map<EntityId, number> | null;
  } = { attached: null, byPotential: null, byName: null, potentialByName: null, perPage: null };

  const lists = (
    which: 'attached' | 'potential' | 'continuation',
  ): Map<string, readonly EntityId[]> => {
    if (which === 'attached') return (w.attached ??= new Map(old.attached));
    if (which === 'potential') return (w.byPotential ??= new Map(old.connectorsByPotential));
    return (w.byName ??= new Map(old.continuationsByName));
  };
  const remove = (which: Parameters<typeof lists>[0], key: string, id: EntityId): void => {
    const m = lists(which);
    const next = (m.get(key) ?? []).filter((x) => x !== id);
    if (next.length === 0) m.delete(key);
    else m.set(key, next);
  };
  const add = (which: Parameters<typeof lists>[0], key: string, id: EntityId): void => {
    const m = lists(which);
    m.set(key, insertSorted(m.get(key) ?? [], id));
  };
  const count = (pageId: EntityId, delta: number): void => {
    const perPage = (w.perPage ??= new Map(old.wiresPerPage));
    const n = (perPage.get(pageId) ?? 0) + delta;
    if (n <= 0) perPage.delete(pageId);
    else perPage.set(pageId, n);
  };

  // Erst alle Entfernungen, dann alle Ergänzungen (unabhängig von der Reihenfolge im ChangeSet).
  for (const pass of ['remove', 'add'] as const) {
    for (const c of changes) {
      if (c.kind === 'potential') {
        if (pass === 'remove' && c.before !== null && c.before.name !== c.after?.name) {
          const byName = (w.potentialByName ??= new Map(old.potentialByName));
          if (byName.get(c.before.name) === c.id) byName.delete(c.before.name);
        }
        if (pass === 'add' && c.after !== null && c.before?.name !== c.after.name) {
          (w.potentialByName ??= new Map(old.potentialByName)).set(c.after.name, c.id);
        }
        continue;
      }
      if (c.kind !== 'pageObject') continue;
      const b = contributionOf(c.before);
      const a = contributionOf(c.after);
      if (b === null && a === null) continue;
      if (pass === 'remove' && b !== null) {
        for (const t of b.attached)
          if (a?.attached.includes(t) !== true) remove('attached', t, c.id);
        if (b.potential !== null && a?.potential !== b.potential)
          remove('potential', b.potential, c.id);
        if (b.continuation !== null && a?.continuation !== b.continuation) {
          remove('continuation', b.continuation, c.id);
        }
        if (b.wirePage !== null && a?.wirePage !== b.wirePage) count(b.wirePage, -1);
      }
      if (pass === 'add' && a !== null) {
        for (const t of a.attached) if (b?.attached.includes(t) !== true) add('attached', t, c.id);
        if (a.potential !== null && b?.potential !== a.potential)
          add('potential', a.potential, c.id);
        if (a.continuation !== null && b?.continuation !== a.continuation) {
          add('continuation', a.continuation, c.id);
        }
        if (a.wirePage !== null && b?.wirePage !== a.wirePage) count(a.wirePage, 1);
      }
    }
  }
  if (
    w.attached === null &&
    w.byPotential === null &&
    w.byName === null &&
    w.potentialByName === null &&
    w.perPage === null
  ) {
    return old;
  }
  return {
    attached: w.attached ?? old.attached,
    connectorsByPotential: w.byPotential ?? old.connectorsByPotential,
    continuationsByName: w.byName ?? old.continuationsByName,
    potentialByName: w.potentialByName ?? old.potentialByName,
    wiresPerPage: w.perPage ?? old.wiresPerPage,
  };
}
