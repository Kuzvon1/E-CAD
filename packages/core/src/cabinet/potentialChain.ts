/**
 * Potential chains of the wiring list (ADR 0049): pins of one cabinet at the same potential, which the schematic
 * only shows with potential connectors, become a chain of wires in mounting order. Pins that are already
 * connected inside the cabinet count as one group. Pure; knows nothing about the document.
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
  /** Anchors that stay a row "to <potential>" (supply, or `asDrawn`). */
  readonly singles: readonly T[];
}

/**
 * `anchors`: the pins of ONE cabinet at ONE potential, already sorted in mounting order. An anchor listed
 * several times (same node) counts once. With `chain`, every group is represented by its first anchor; a single
 * group stays one row to the potential.
 */
export function buildPotentialChain<T>(
  anchors: readonly T[],
  nodeOf: (anchor: T) => string,
  groups: NodeGroups,
  chain: boolean,
): PotentialChain<T> {
  const seen = new Set<string>();
  const representatives: T[] = [];
  for (const anchor of anchors) {
    const key = chain ? groups.find(nodeOf(anchor)) : nodeOf(anchor);
    if (seen.has(key)) continue;
    seen.add(key);
    representatives.push(anchor);
  }
  if (!chain || representatives.length < 2) return { links: [], singles: representatives };
  const links = representatives
    .slice(1)
    .map((next, i): readonly [T, T] => [representatives[i] ?? next, next]);
  return { links, singles: [] };
}
