/**
 * Potential chains of the wiring list (ADR 0049): pins of one cabinet at the same potential, which the schematic
 * only shows with potential connectors, become a chain of wires in mounting order. Pins that are already
 * connected inside the cabinet count as one group. Only pins with the same cross section are chained, each
 * cross section in its own sub chain. Pure; knows nothing about the document.
 */

/** Union-find over wiring nodes (one node per physical connection point). */
export class NodeGroups {
  readonly #parent = new Map<string, string>();

  find(node: string): string {
    let root = node;
    for (let next = this.#parent.get(root); next !== undefined; next = this.#parent.get(root)) {
      root = next;
    }
    // Path compression.
    for (let current = node; current !== root;) {
      const next = this.#parent.get(current) ?? root;
      this.#parent.set(current, root);
      current = next;
    }
    return root;
  }

  union(a: string, b: string): void {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA !== rootB) this.#parent.set(rootA, rootB);
  }
}

export interface PotentialChain<T> {
  /** Proposed wires; the first entry of a pair is the earlier one in mounting order. */
  readonly links: readonly (readonly [T, T])[];
  /**
   * Anchors that stay a row "to <potential>": the only group of a potential, or the start of every sub chain
   * if there are several.
   */
  readonly singles: readonly T[];
  /** Per representative of a group: the other anchors of its group, which get no row of their own. */
  readonly merged: ReadonlyMap<T, readonly T[]>;
}

/**
 * `anchors`: the pins of ONE cabinet at ONE potential, already sorted in mounting order. Anchors in the same
 * group (connected inside the cabinet, or the same node) count once. A group is chained with the LARGEST cross
 * section among its anchors and represented by its first anchor with that section, so a thin wire never feeds a
 * thick one. Unknown sections (`null`) are a sub chain of their own.
 */
export function buildPotentialChain<T>(
  anchors: readonly T[],
  nodeOf: (anchor: T) => string,
  groups: NodeGroups,
  sizeOf: (anchor: T) => number | null,
): PotentialChain<T> {
  const members = new Map<string, T[]>();
  for (const anchor of anchors) {
    const key = groups.find(nodeOf(anchor));
    const list = members.get(key);
    if (list === undefined) members.set(key, [anchor]);
    else list.push(anchor);
  }

  const merged = new Map<T, readonly T[]>();
  const subChains = new Map<number | null, T[]>();
  const position = new Map(anchors.map((anchor, i) => [anchor, i]));
  const chosen: { readonly representative: T; readonly size: number | null }[] = [];
  for (const list of members.values()) {
    const size = list.reduce<number | null>((largest, anchor) => {
      const own = sizeOf(anchor);
      return own !== null && (largest === null || own > largest) ? own : largest;
    }, null);
    const representative = list.find((anchor) => sizeOf(anchor) === size);
    if (representative === undefined) continue;
    merged.set(
      representative,
      list.filter((anchor) => anchor !== representative),
    );
    chosen.push({ representative, size });
  }
  chosen.sort(
    (a, b) => (position.get(a.representative) ?? 0) - (position.get(b.representative) ?? 0),
  );
  for (const { representative, size } of chosen) {
    const list = subChains.get(size);
    if (list === undefined) subChains.set(size, [representative]);
    else list.push(representative);
  }

  const links: (readonly [T, T])[] = [];
  const singles: T[] = [];
  for (const representatives of subChains.values()) {
    const [first] = representatives;
    if (first === undefined) continue;
    if (subChains.size > 1 || representatives.length === 1) singles.push(first);
    representatives.slice(1).forEach((next, i) => links.push([representatives[i] ?? first, next]));
  }
  return { links, singles, merged };
}
