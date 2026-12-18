import type { DocumentState } from '../contracts/commands';
import type {
  EntityId,
  Page,
  PageKind,
  StructureAspect,
  StructureNode,
} from '../contracts/document';
import {
  formatDesignation,
  formatPageDesignation,
  comparePageKeys,
  pageSortKey,
} from '../rules/designation';
import { getOrderedPages, structureChain } from './pageOrder';

export interface PageTreePage {
  readonly type: 'page';
  readonly key: string;
  readonly pageId: EntityId;
  readonly number: number;
  readonly title: string;
  readonly kind: PageKind;
  /** Kennzeichnung, z. B. `=A1+S1/3`. */
  readonly designation: string;
  /** Laufende Blattnummer (1-basiert) im Projekt. */
  readonly index: number;
}

export interface PageTreeStructure {
  readonly type: StructureAspect;
  readonly key: string;
  readonly nodeId: EntityId;
  readonly code: string;
  readonly description: string;
  /** Kennzeichenkette bis zu diesem Knoten, z. B. `=A1=M2`. */
  readonly designation: string;
  readonly children: readonly PageTreeNode[];
}

/** Seiten ohne Funktion und Ort. */
export interface PageTreeUnassigned {
  readonly type: 'unassigned';
  readonly key: 'unassigned';
  readonly children: readonly PageTreePage[];
}

export type PageTreeNode = PageTreePage | PageTreeStructure | PageTreeUnassigned;

export interface PageTree {
  readonly roots: readonly PageTreeNode[];
  readonly pageCount: number;
}

export interface PageTreeOptions {
  /** Funktionsknoten ohne Seiten (und ohne Unterknoten mit Seiten) weglassen. Standard: anzeigen. */
  readonly pruneEmptyFunctions?: boolean;
}

interface MutableStructure {
  type: StructureAspect;
  key: string;
  node: StructureNode;
  designation: string;
  pages: PageTreePage[];
  locations: Map<EntityId, MutableStructure>;
  functions: Map<EntityId, MutableStructure>;
}

function codeCmp(a: { node: StructureNode }, b: { node: StructureNode }): number {
  return (
    comparePageKeys(pageSortKey([a.node.code], [], 0), pageSortKey([b.node.code], [], 0)) ||
    (a.node.id < b.node.id ? -1 : 1)
  );
}

/**
 * Seitenbaum (abgeleitet, nie gespeichert): Funktionsknoten (=) hierarchisch, darunter je Seite benutzte
 * Ortsknoten (+) hierarchisch, darunter die Seiten nach Nummer. Reihenfolge je Ebene: erst Seiten direkt
 * an diesem Knoten, dann Orte, dann Unterfunktionen – Geschwister nach Code (natürliche Zahlenreihenfolge,
 * `pageSortKey`). Die Traversierung ergibt dieselbe Folge wie `getOrderedPages` (= Blattnummern).
 * Reihenfolge: Seiten ohne Zuordnung, Seiten nur mit Ort (Ortsbaum auf oberster Ebene), Funktionsbaum.
 */
export function buildPageTree(state: DocumentState, options: PageTreeOptions = {}): PageTree {
  const style = state.settings.designationStyle;
  const ordered = getOrderedPages(state);
  const indexOf = new Map<EntityId, number>();
  ordered.forEach((p, i) => indexOf.set(p.id, i + 1));

  const mk = (type: StructureAspect, node: StructureNode, parentKey: string): MutableStructure => ({
    type,
    key: `${parentKey}/${type === 'function' ? '=' : '+'}${node.id}`,
    node,
    designation: formatDesignation(
      structureChain(state, node.id).map((n) => ({ aspect: type, code: n.code })),
      style,
    ),
    pages: [],
    locations: new Map(),
    functions: new Map(),
  });

  const rootFunctions = new Map<EntityId, MutableStructure>();
  const rootLocations = new Map<EntityId, MutableStructure>();
  const unassigned: PageTreePage[] = [];

  // Alle Funktionsknoten anlegen (auch ohne Seiten)
  const fnNodes = new Map<EntityId, MutableStructure>();
  const nodesByDepth = [...state.structureNodes.values()]
    .filter((n) => n.aspect === 'function')
    .map((n) => ({ n, depth: structureChain(state, n.id).length }))
    .sort((a, b) => a.depth - b.depth);
  for (const { n } of nodesByDepth) {
    const parent = n.parentId === null ? undefined : fnNodes.get(n.parentId);
    const m = mk('function', n, parent?.key ?? '');
    fnNodes.set(n.id, m);
    (parent?.functions ?? rootFunctions).set(n.id, m);
  }

  const ensureLocation = (
    container: Map<EntityId, MutableStructure>,
    parentKey: string,
    chain: StructureNode[],
  ): MutableStructure | null => {
    let map = container;
    let key = parentKey;
    let cur: MutableStructure | null = null;
    for (const n of chain) {
      let m = map.get(n.id);
      if (m === undefined) {
        m = mk('location', n, key);
        map.set(n.id, m);
      }
      cur = m;
      key = m.key;
      map = m.locations;
    }
    return cur;
  };

  for (const page of ordered) {
    const leaf: PageTreePage = pageNode(state, page, indexOf, style);
    const fn = page.functionNodeId === null ? undefined : fnNodes.get(page.functionNodeId);
    const locChain = structureChain(state, page.locationNodeId);
    if (fn === undefined && locChain.length === 0) {
      unassigned.push(leaf);
      continue;
    }
    const container = fn === undefined ? rootLocations : fn.locations;
    const loc = ensureLocation(container, fn?.key ?? '', locChain);
    if (loc !== null) loc.pages.push(leaf);
    else if (fn !== undefined) fn.pages.push(leaf);
  }

  const finish = (m: MutableStructure): PageTreeStructure | null => {
    const locations = [...m.locations.values()].sort(codeCmp).map(finish);
    const functions = [...m.functions.values()].sort(codeCmp).map(finish);
    const children: PageTreeNode[] = [
      ...m.pages,
      ...locations.filter((x): x is PageTreeStructure => x !== null),
      ...functions.filter((x): x is PageTreeStructure => x !== null),
    ];
    if (m.type === 'function' && options.pruneEmptyFunctions === true && children.length === 0) {
      return null;
    }
    return {
      type: m.type,
      key: m.key,
      nodeId: m.node.id,
      code: m.node.code,
      description: m.node.description,
      designation: m.designation,
      children,
    };
  };

  const roots: PageTreeNode[] = [];
  if (unassigned.length > 0)
    roots.push({ type: 'unassigned', key: 'unassigned', children: unassigned });
  for (const m of [...rootLocations.values()].sort(codeCmp)) {
    const f = finish(m);
    if (f !== null) roots.push(f);
  }
  for (const m of [...rootFunctions.values()].sort(codeCmp)) {
    const f = finish(m);
    if (f !== null) roots.push(f);
  }
  return { roots, pageCount: ordered.length };
}

function pageNode(
  state: DocumentState,
  page: Page,
  indexOf: ReadonlyMap<EntityId, number>,
  style: DocumentState['settings']['designationStyle'],
): PageTreePage {
  return {
    type: 'page',
    key: page.id,
    pageId: page.id,
    number: page.number,
    title: page.title,
    kind: page.kind,
    designation: formatPageDesignation(
      structureChain(state, page.functionNodeId).map((n) => n.code),
      structureChain(state, page.locationNodeId).map((n) => n.code),
      page.number,
      style,
    ),
    index: indexOf.get(page.id) ?? 0,
  };
}

/** Seiten in Traversierungsreihenfolge des Baums (Blattreihenfolge). */
export function flattenPageTree(tree: PageTree): PageTreePage[] {
  const out: PageTreePage[] = [];
  const walk = (n: PageTreeNode): void => {
    if (n.type === 'page') out.push(n);
    else for (const c of n.children) walk(c);
  };
  for (const r of tree.roots) walk(r);
  return out;
}
