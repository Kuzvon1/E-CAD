import type { Box } from '../contracts/geometry';
import type { SpatialIndex, SpatialIndexFactory } from '../contracts/query';

/**
 * Dynamischer R-Baum (docs/adr/0011-spatial-index.md). Eigene Implementierung nach dem öffentlich
 * beschriebenen Verfahren (Guttman 1984; Split nach Beckmann et al. 1990 „R*-artig“: Achse mit
 * kleinster Randsumme, Teilung mit kleinster Überlappung; Massenaufbau per Sort-Tile-Recursive,
 * Leutenegger et al. 1997).
 *
 * Eigenschaften:
 * - Alle Blätter liegen auf derselben Tiefe; Knoten haben 2..`maxEntries` Einträge (Wurzel ≥ 2 bzw. Blatt).
 * - Hüllkörper sind ABGESCHLOSSEN (Berühren zählt als Schnitt), passend zu `boxIntersects`.
 * - Jeder Schlüssel kommt höchstens einmal vor; erneutes `insert` desselben Schlüssels ersetzt den Eintrag.
 * - Löschen verdichtet den Baum: unterbesetzte Knoten werden aufgelöst und ihre Einträge neu eingefügt.
 */

interface Entry<T> {
  readonly key: T;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Blattknoten, der diesen Eintrag enthält. */
  parent: Node<T>;
}

interface Node<T> {
  leaf: boolean;
  children: (Node<T> | Entry<T>)[];
  parent: Node<T> | null;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

type Item<T> = Node<T> | Entry<T>;

/** Index mit Prüfmöglichkeit für Tests. */
export interface RTree<T> extends SpatialIndex<T> {
  /** Baumhöhe (1 = nur Wurzelblatt). */
  readonly height: number;
  /** Prüft alle Invarianten (Hüllkörper eng, Elternverweise, gleiche Blatttiefe, Besetzung); wirft bei Verstoß. */
  checkInvariants(): void;
}

const DefaultMaxEntries = 16;

function emptyNode<T>(leaf: boolean): Node<T> {
  return {
    leaf,
    children: [],
    parent: null,
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };
}

function area(b: { minX: number; minY: number; maxX: number; maxY: number }): number {
  return Math.max(0, b.maxX - b.minX) * Math.max(0, b.maxY - b.minY);
}

function margin(b: { minX: number; minY: number; maxX: number; maxY: number }): number {
  return b.maxX - b.minX + (b.maxY - b.minY);
}

function enlargedArea(
  a: { minX: number; minY: number; maxX: number; maxY: number },
  b: { minX: number; minY: number; maxX: number; maxY: number },
): number {
  return (
    (Math.max(a.maxX, b.maxX) - Math.min(a.minX, b.minX)) *
    (Math.max(a.maxY, b.maxY) - Math.min(a.minY, b.minY))
  );
}

function overlapArea(
  a: { minX: number; minY: number; maxX: number; maxY: number },
  b: { minX: number; minY: number; maxX: number; maxY: number },
): number {
  const w = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const h = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  return w > 0 && h > 0 ? w * h : 0;
}

function extend(
  target: { minX: number; minY: number; maxX: number; maxY: number },
  b: { minX: number; minY: number; maxX: number; maxY: number },
): void {
  if (b.minX < target.minX) target.minX = b.minX;
  if (b.minY < target.minY) target.minY = b.minY;
  if (b.maxX > target.maxX) target.maxX = b.maxX;
  if (b.maxY > target.maxY) target.maxY = b.maxY;
}

function recompute<T>(node: Node<T>): void {
  node.minX = Infinity;
  node.minY = Infinity;
  node.maxX = -Infinity;
  node.maxY = -Infinity;
  for (const c of node.children) extend(node, c);
}

function isNode<T>(item: Item<T>): item is Node<T> {
  return 'children' in item;
}

/** Erzeugt einen dynamischen R-Baum. `maxEntries` (Standard 16) = maximale Einträge je Knoten. */
export function createSpatialIndex<T>(options?: { readonly maxEntries?: number }): RTree<T> {
  const max = Math.max(4, Math.floor(options?.maxEntries ?? DefaultMaxEntries));
  const min = Math.max(2, Math.ceil(max * 0.4));

  let root: Node<T> = emptyNode<T>(true);
  let height = 1;
  const entries = new Map<T, Entry<T>>();

  // --- Einfügen ------------------------------------------------------------------------------

  function chooseLeaf(entry: Entry<T>): Node<T> {
    let node = root;
    while (!node.leaf) {
      let best: Node<T> | null = null;
      let bestEnlarge = Infinity;
      let bestArea = Infinity;
      for (const c of node.children as Node<T>[]) {
        const a = area(c);
        const enlarge = enlargedArea(c, entry) - a;
        if (enlarge < bestEnlarge || (enlarge === bestEnlarge && a < bestArea)) {
          best = c;
          bestEnlarge = enlarge;
          bestArea = a;
        }
      }
      node = best ?? (node.children[0] as Node<T>);
    }
    return node;
  }

  function sortBy(items: Item<T>[], axis: 0 | 1): void {
    if (axis === 0) items.sort((a, b) => a.minX - b.minX || a.maxX - b.maxX);
    else items.sort((a, b) => a.minY - b.minY || a.maxY - b.maxY);
  }

  /** Teilt einen übervollen Knoten; liefert den neuen Geschwisterknoten (Hälfte der Einträge). */
  function split(node: Node<T>): Node<T> {
    const items = node.children;
    const n = items.length;
    const boxOf = (
      from: number,
      to: number,
    ): { minX: number; minY: number; maxX: number; maxY: number } => {
      const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      for (let i = from; i < to; i++) {
        const c = items[i];
        if (c !== undefined) extend(b, c);
      }
      return b;
    };
    // Achse wählen: kleinere Summe der Randlängen über alle zulässigen Teilungen
    const marginSum = (axis: 0 | 1): number => {
      sortBy(items, axis);
      let sum = 0;
      for (let k = min; k <= n - min; k++) sum += margin(boxOf(0, k)) + margin(boxOf(k, n));
      return sum;
    };
    const mx = marginSum(0);
    const my = marginSum(1);
    const axis: 0 | 1 = mx <= my ? 0 : 1;
    sortBy(items, axis);
    // Teilungsindex: kleinste Überlappung, dann kleinste Fläche
    let bestK = min;
    let bestOverlap = Infinity;
    let bestArea = Infinity;
    for (let k = min; k <= n - min; k++) {
      const b1 = boxOf(0, k);
      const b2 = boxOf(k, n);
      const overlap = overlapArea(b1, b2);
      const a = area(b1) + area(b2);
      if (overlap < bestOverlap || (overlap === bestOverlap && a < bestArea)) {
        bestOverlap = overlap;
        bestArea = a;
        bestK = k;
      }
    }
    const sibling = emptyNode<T>(node.leaf);
    sibling.children = items.splice(bestK);
    for (const c of sibling.children) {
      if (isNode(c)) c.parent = sibling;
      else c.parent = sibling;
    }
    recompute(node);
    recompute(sibling);
    return sibling;
  }

  function insertEntry(entry: Entry<T>): void {
    let node: Node<T> | null = chooseLeaf(entry);
    entry.parent = node;
    node.children.push(entry);
    extend(node, entry);
    // aufwärts: Hüllkörper nachführen, bei Überlauf teilen
    while (node !== null) {
      let sibling: Node<T> | null = null;
      if (node.children.length > max) sibling = split(node);
      const parent: Node<T> | null = node.parent;
      if (sibling !== null) {
        if (parent === null) {
          const newRoot = emptyNode<T>(false);
          newRoot.children.push(node, sibling);
          node.parent = newRoot;
          sibling.parent = newRoot;
          recompute(newRoot);
          root = newRoot;
          height++;
          return;
        }
        sibling.parent = parent;
        parent.children.push(sibling);
        recompute(parent);
      } else if (parent !== null) {
        extend(parent, node);
      }
      node = parent;
    }
  }

  // --- Entfernen -----------------------------------------------------------------------------

  function collectEntries(node: Node<T>, out: Entry<T>[]): void {
    for (const c of node.children) {
      if (isNode(c)) collectEntries(c, out);
      else out.push(c);
    }
  }

  function condense(start: Node<T>): void {
    const orphans: Entry<T>[] = [];
    let node: Node<T> = start;
    while (node.parent !== null) {
      const parent: Node<T> = node.parent;
      if (node.children.length < min) {
        const i = parent.children.indexOf(node);
        if (i >= 0) parent.children.splice(i, 1);
        collectEntries(node, orphans);
      } else {
        recompute(node);
      }
      node = parent;
    }
    recompute(root);
    // Wurzel verkürzen
    while (!root.leaf && root.children.length === 1) {
      const only = root.children[0] as Node<T>;
      only.parent = null;
      root = only;
      height--;
    }
    if (!root.leaf && root.children.length === 0) {
      root = emptyNode<T>(true);
      height = 1;
    }
    for (const e of orphans) insertEntry(e);
  }

  function removeEntry(entry: Entry<T>): void {
    const leaf = entry.parent;
    const i = leaf.children.indexOf(entry);
    if (i >= 0) leaf.children.splice(i, 1);
    condense(leaf);
  }

  // --- Massenaufbau (STR) --------------------------------------------------------------------

  function packLevel(items: Item<T>[], leaf: boolean): Node<T>[] {
    const count = items.length;
    const nodeCount = Math.ceil(count / max);
    const sliceCount = Math.ceil(Math.sqrt(nodeCount));
    const sliceSize = sliceCount * max;
    items.sort((a, b) => a.minX + a.maxX - (b.minX + b.maxX));
    const out: Node<T>[] = [];
    for (let s = 0; s < count; s += sliceSize) {
      const slice = items.slice(s, s + sliceSize);
      slice.sort((a, b) => a.minY + a.maxY - (b.minY + b.maxY));
      for (let k = 0; k < slice.length; k += max) {
        const node = emptyNode<T>(leaf);
        node.children = slice.slice(k, k + max);
        for (const c of node.children) c.parent = node;
        recompute(node);
        out.push(node);
      }
    }
    return out;
  }

  // --- Schnittstelle -------------------------------------------------------------------------

  const index: RTree<T> = {
    get size(): number {
      return entries.size;
    },
    get height(): number {
      return height;
    },
    insert(key: T, box: Box): void {
      const existing = entries.get(key);
      if (existing !== undefined) removeEntry(existing);
      const entry: Entry<T> = {
        key,
        minX: box.minX,
        minY: box.minY,
        maxX: box.maxX,
        maxY: box.maxY,
        parent: root,
      };
      entries.set(key, entry);
      insertEntry(entry);
    },
    remove(key: T): boolean {
      const entry = entries.get(key);
      if (entry === undefined) return false;
      entries.delete(key);
      removeEntry(entry);
      return true;
    },
    update(key: T, box: Box): void {
      index.insert(key, box);
    },
    search(box: Box): T[] {
      const result: T[] = [];
      if (entries.size === 0) return result;
      const { minX, minY, maxX, maxY } = box;
      const stack: Node<T>[] = [];
      if (root.minX <= maxX && root.maxX >= minX && root.minY <= maxY && root.maxY >= minY)
        stack.push(root);
      while (stack.length > 0) {
        const node = stack.pop();
        if (node === undefined) break;
        const children = node.children;
        for (const c of children) {
          if (c.minX <= maxX && c.maxX >= minX && c.minY <= maxY && c.maxY >= minY) {
            if (node.leaf) result.push((c as Entry<T>).key);
            else stack.push(c as Node<T>);
          }
        }
      }
      return result;
    },
    load(items: readonly { readonly key: T; readonly box: Box }[]): void {
      index.clear();
      // Doppelte Schlüssel: der letzte Eintrag gewinnt.
      for (const it of items) {
        entries.set(it.key, {
          key: it.key,
          minX: it.box.minX,
          minY: it.box.minY,
          maxX: it.box.maxX,
          maxY: it.box.maxY,
          parent: root,
        });
      }
      if (entries.size === 0) return;
      let level: Item<T>[] = [...entries.values()];
      let nodes = packLevel(level, true);
      height = 1;
      while (nodes.length > 1) {
        level = nodes;
        nodes = packLevel(level, false);
        height++;
      }
      root = nodes[0] ?? emptyNode<T>(true);
      root.parent = null;
    },
    clear(): void {
      entries.clear();
      root = emptyNode<T>(true);
      height = 1;
    },
    checkInvariants(): void {
      let counted = 0;
      const check = (node: Node<T>, depth: number, isRoot: boolean): number => {
        if (!isRoot && node.children.length < 1) throw new Error('empty node');
        if (node.children.length > max) throw new Error('node overfull');
        const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
        let leafDepth = -1;
        for (const c of node.children) {
          if (c.parent !== node) throw new Error('wrong parent');
          extend(b, c);
          if (node.leaf) {
            if (isNode(c)) throw new Error('node in leaf');
            counted++;
            if (entries.get(c.key) !== c) throw new Error('entry map mismatch');
            leafDepth = depth;
          } else {
            if (!isNode(c)) throw new Error('entry in inner node');
            const d = check(c, depth + 1, false);
            if (leafDepth >= 0 && leafDepth !== d) throw new Error('uneven leaf depth');
            leafDepth = d;
          }
        }
        if (node.children.length > 0) {
          if (
            b.minX !== node.minX ||
            b.minY !== node.minY ||
            b.maxX !== node.maxX ||
            b.maxY !== node.maxY
          )
            throw new Error('box not tight');
        }
        return leafDepth;
      };
      if (root.parent !== null) throw new Error('root has parent');
      if (root.children.length > 0 || entries.size > 0) {
        const leafDepth = check(root, 1, true);
        if (leafDepth !== height)
          throw new Error(`height mismatch ${String(leafDepth)} vs ${String(height)}`);
        if (!root.leaf && root.children.length < 2) throw new Error('inner root with one child');
      }
      if (counted !== entries.size) throw new Error('size mismatch');
    },
  };
  return index;
}

/** Fabrik nach Contract `SpatialIndexFactory`. */
export const spatialIndexFactory: SpatialIndexFactory = <T>(options?: {
  readonly maxEntries?: number;
}): SpatialIndex<T> => createSpatialIndex<T>(options);
