import type { DocumentState } from '../contracts/commands';
import type {
  DocumentSnapshot,
  EntityId,
  Layer,
  Page,
  PageObject,
  ProjectProperty,
  ProjectSettings,
  StructureNode,
} from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type { TitleBlockTemplate } from '../contracts/titleBlock';
import { ecadError, err, ok } from '../result';
import { checkSnapshotIntegrity } from './integrity';

/** Reihenfolge der Seitenobjekte: Layer.sortOrder, dann z, dann id (Zeichenreihenfolge). */
export type PageIndex = ReadonlyMap<EntityId, readonly EntityId[]>;

const EMPTY_IDS: readonly EntityId[] = Object.freeze([]);

/** Teile eines Zustands; `revision` und Maps werden von `makeState` zusammengesetzt. */
export interface StateParts {
  readonly revision: number;
  readonly settings: ProjectSettings;
  readonly properties: ReadonlyMap<string, ProjectProperty>;
  readonly structureNodes: ReadonlyMap<EntityId, StructureNode>;
  readonly layers: ReadonlyMap<EntityId, Layer>;
  readonly titleBlockTemplates: ReadonlyMap<EntityId, TitleBlockTemplate>;
  readonly pages: ReadonlyMap<EntityId, Page>;
  readonly pageObjects: ReadonlyMap<EntityId, PageObject>;
}

const indexByState = new WeakMap<DocumentState, PageIndex>();

/** Setzt einen Zustand samt Seitenindex zusammen. */
export function makeState(parts: StateParts, index: PageIndex): DocumentState {
  const state: DocumentState = {
    ...parts,
    getPageObjectIds(pageId: EntityId): readonly EntityId[] {
      return index.get(pageId) ?? EMPTY_IDS;
    },
  };
  indexByState.set(state, index);
  return state;
}

/** Seitenindex eines Zustands; für fremde `DocumentState`-Implementierungen wird er neu aufgebaut. */
export function getPageIndex(state: DocumentState): PageIndex {
  const known = indexByState.get(state);
  if (known !== undefined) return known;
  const built = buildPageIndex(state.layers, state.pageObjects);
  indexByState.set(state, built);
  return built;
}

function cmpString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Vergleichsfunktion für die Zeichenreihenfolge. Unbekannte Layer sortieren zuerst. */
export function createObjectComparator(
  layers: ReadonlyMap<EntityId, Layer>,
  objects: ReadonlyMap<EntityId, PageObject>,
): (a: EntityId, b: EntityId) => number {
  return (a, b) => {
    const oa = objects.get(a);
    const ob = objects.get(b);
    if (oa === undefined || ob === undefined) return cmpString(a, b);
    const la = layers.get(oa.layerId)?.sortOrder ?? Number.MIN_SAFE_INTEGER;
    const lb = layers.get(ob.layerId)?.sortOrder ?? Number.MIN_SAFE_INTEGER;
    if (la !== lb) return la < lb ? -1 : 1;
    if (oa.z !== ob.z) return oa.z < ob.z ? -1 : 1;
    return cmpString(a, b);
  };
}

export function buildPageIndex(
  layers: ReadonlyMap<EntityId, Layer>,
  objects: ReadonlyMap<EntityId, PageObject>,
): PageIndex {
  const groups = new Map<EntityId, EntityId[]>();
  for (const o of objects.values()) {
    const list = groups.get(o.pageId);
    if (list === undefined) groups.set(o.pageId, [o.id]);
    else list.push(o.id);
  }
  const cmp = createObjectComparator(layers, objects);
  for (const list of groups.values()) list.sort(cmp);
  return groups;
}

function toMap<K, V>(items: readonly V[], key: (v: V) => K): Map<K, V> {
  const m = new Map<K, V>();
  for (const it of items) m.set(key(it), it);
  return m;
}

/**
 * Erzeugt einen Zustand aus einem Schnappschuss und validiert dabei alles (Entitäten, Eindeutigkeit der IDs,
 * Referenzen, Eindeutigkeit von Strukturcode und Seitennummer, mitgelieferte Layer). Der Zustand übernimmt
 * `snapshot.revision` NICHT: lokale Revision beginnt bei 0.
 */
export function createDocumentState(snapshot: DocumentSnapshot): EcadResult<DocumentState> {
  const maps = {
    properties: toMap(snapshot.properties, (p) => p.key),
    structureNodes: toMap(snapshot.structureNodes, (n) => n.id),
    layers: toMap(snapshot.layers, (l) => l.id),
    titleBlockTemplates: toMap(snapshot.titleBlockTemplates, (t) => t.id),
    pages: toMap(snapshot.pages, (p) => p.id),
    pageObjects: toMap(snapshot.pageObjects, (o) => o.id),
  };
  const counts: [number, number][] = [
    [snapshot.properties.length, maps.properties.size],
    [snapshot.structureNodes.length, maps.structureNodes.size],
    [snapshot.layers.length, maps.layers.size],
    [snapshot.titleBlockTemplates.length, maps.titleBlockTemplates.size],
    [snapshot.pages.length, maps.pages.size],
    [snapshot.pageObjects.length, maps.pageObjects.size],
  ];
  if (counts.some(([a, b]) => a !== b)) {
    return err(
      ecadError(
        'INVALID_DOCUMENT_CHANGE',
        { reason: 'duplicateId' },
        'duplicate entity id in snapshot',
      ),
    );
  }
  const parts: StateParts = { revision: 0, settings: snapshot.settings, ...maps };
  const checked = checkSnapshotIntegrity(parts, snapshot);
  if (!checked.ok) return checked;
  return ok(makeState(parts, buildPageIndex(maps.layers, maps.pageObjects)));
}

function sortedBy<T>(map: ReadonlyMap<string, T>): T[] {
  return [...map.entries()].sort(([a], [b]) => cmpString(a, b)).map(([, v]) => v);
}

/** Schnappschuss eines Zustands; alle Listen sortiert nach ID (bzw. Schlüssel), deterministisch. */
export function toDocumentSnapshot(
  state: DocumentState,
  sessionId: string,
  revision: number,
): DocumentSnapshot {
  return {
    sessionId,
    revision,
    settings: state.settings,
    properties: sortedBy(state.properties),
    structureNodes: sortedBy(state.structureNodes),
    layers: sortedBy(state.layers),
    titleBlockTemplates: sortedBy(state.titleBlockTemplates),
    pages: sortedBy(state.pages),
    pageObjects: sortedBy(state.pageObjects),
  };
}
