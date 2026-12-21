import type { Article, ArticleAssignment, ArticleOwnerRef } from '../contracts/articles';
import type { EntityChange } from '../contracts/changes';
import type { EntityId } from '../contracts/document';
import type { ReportDefinition, ReportSection, ReportTemplate } from '../contracts/reportTemplates';
import { articleKeyString } from '../articles/validateArticle';
import { bySortIndex } from './terminalCableIndex';

/**
 * Hilfsindizes für Artikel, Zuordnungen, Berichtsvorlagen und -definitionen (M6, `ArticleStateExtension`),
 * inkrementell gepflegt mit Strukturteilung wie `TerminalCableIndex`: unberührte Maps und Listen bleiben
 * referenzgleich.
 *
 * Listen: `assignmentsByOwner` und `definitionsBySection` nach (`sortIndex`, ID), `assignmentsByArticle`
 * nach ID. Eindeutigkeits-Maps (`articleByKey`, `templateByName`) erkennen keine Doppelten; das Laden
 * vergleicht deshalb ihre Größe mit der Entitätenzahl.
 */
export interface ArticleIndex {
  /** `articleKeyString(key)` → Projektartikel. */
  readonly articleByKey: ReadonlyMap<string, EntityId>;
  /** `ownerKey(owner)` → Zuordnungen, alle Varianten. */
  readonly assignmentsByOwner: ReadonlyMap<string, readonly EntityId[]>;
  readonly assignmentsByArticle: ReadonlyMap<EntityId, readonly EntityId[]>;
  readonly definitionsBySection: ReadonlyMap<ReportSection, readonly EntityId[]>;
  readonly templateByName: ReadonlyMap<string, EntityId>;
}

/** Entitäten, aus denen der Index entsteht. */
export interface ArticleMaps {
  readonly articles: ReadonlyMap<EntityId, Article>;
  readonly articleAssignments: ReadonlyMap<EntityId, ArticleAssignment>;
  readonly reportTemplates: ReadonlyMap<EntityId, ReportTemplate>;
  readonly reportDefinitions: ReadonlyMap<EntityId, ReportDefinition>;
}

/** Schlüssel der Besitzer-Liste. */
export function ownerKey(owner: ArticleOwnerRef): string {
  return `${owner.kind}\u0000${owner.id}`;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type MultiKey = 'assignmentsByOwner' | 'assignmentsByArticle' | 'definitionsBySection';
type UniqueKey = 'articleByKey' | 'templateByName';

const MultiKeys: readonly MultiKey[] = [
  'assignmentsByOwner',
  'assignmentsByArticle',
  'definitionsBySection',
];
const UniqueKeys: readonly UniqueKey[] = ['articleByKey', 'templateByName'];

interface Contribution {
  readonly multi: readonly (readonly [MultiKey, string])[];
  readonly unique: readonly (readonly [UniqueKey, string])[];
}

const NONE: Contribution = { multi: [], unique: [] };

function contributionOf(change: Pick<EntityChange, 'kind'>, value: unknown): Contribution {
  if (value === null || value === undefined) return NONE;
  switch (change.kind) {
    case 'article':
      return { multi: [], unique: [['articleByKey', articleKeyString(value as Article)]] };
    case 'articleAssignment': {
      const a = value as ArticleAssignment;
      return {
        multi: [
          ['assignmentsByOwner', ownerKey(a.owner)],
          ['assignmentsByArticle', a.articleId],
        ],
        unique: [],
      };
    }
    case 'reportTemplate':
      return { multi: [], unique: [['templateByName', (value as ReportTemplate).name]] };
    case 'reportDefinition':
      return {
        multi: [['definitionsBySection', (value as ReportDefinition).section]],
        unique: [],
      };
    default:
      return NONE;
  }
}

const RelevantKinds: ReadonlySet<string> = new Set([
  'article',
  'articleAssignment',
  'reportTemplate',
  'reportDefinition',
]);

function comparatorFor(
  key: MultiKey,
  maps: Pick<ArticleMaps, 'articleAssignments' | 'reportDefinitions'>,
): (a: EntityId, b: EntityId) => number {
  if (key === 'assignmentsByOwner') return bySortIndex(maps.articleAssignments);
  if (key === 'definitionsBySection') return bySortIndex(maps.reportDefinitions);
  return cmp;
}

function emptyIndex(): ArticleIndex {
  return {
    articleByKey: new Map(),
    assignmentsByOwner: new Map(),
    assignmentsByArticle: new Map(),
    definitionsBySection: new Map(),
    templateByName: new Map(),
  };
}

/** Baut den Index vollständig auf (Laden). */
export function buildArticleIndex(maps: ArticleMaps): ArticleIndex {
  const changes: EntityChange[] = [];
  const add = <T>(kind: EntityChange['kind'], m: ReadonlyMap<EntityId, T>): void => {
    for (const [id, v] of m) changes.push({ kind, id, before: null, after: v } as EntityChange);
  };
  add('article', maps.articles);
  add('articleAssignment', maps.articleAssignments);
  add('reportTemplate', maps.reportTemplates);
  add('reportDefinition', maps.reportDefinitions);
  return updateArticleIndex(emptyIndex(), changes, maps);
}

/**
 * Pflegt den Index inkrementell; ohne relevante Änderung bleibt `old` referenzgleich. `maps` ist der
 * NEUE Zustand (für die Sortierung nach `sortIndex`).
 */
export function updateArticleIndex(
  old: ArticleIndex,
  changes: readonly EntityChange[],
  maps: Pick<ArticleMaps, 'articleAssignments' | 'reportDefinitions'>,
): ArticleIndex {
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
  }
  if (touched.size === 0 && uniqueOps.size === 0) return old;

  const next: Record<string, unknown> = { ...old };
  for (const key of MultiKeys) {
    const t = touched.get(key);
    if (t === undefined) continue;
    const m = new Map<string, readonly EntityId[]>(
      old[key] as ReadonlyMap<string, readonly EntityId[]>,
    );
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
  return next as unknown as ArticleIndex;
}
