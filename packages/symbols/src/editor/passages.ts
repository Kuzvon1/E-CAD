import {
  PotentialPathRules,
  proposePathContactKinds,
  resolvePotentialPaths,
  type SymbolDefinition,
} from '@ecad/core';

/**
 * Kontaktart je Durchgang im Symbol-Editor (M14, ADR 0090). `pathContactKinds` verlangt ausdrückliche Durchgänge. Damit
 * neue oder verschobene Anschlüsse trotzdem wie sonst einen Durchgang bekommen, führt der Editor die Liste nach.
 */

export type PathContactKind = 'NO' | 'NC';
type Path = readonly [string, string];

function withoutPassages(def: SymbolDefinition): SymbolDefinition {
  const { potentialPaths: _paths, pathContactKinds: _kinds, ...rest } = def;
  return rest;
}
/** Durchgänge, die aus Lage und Funktion folgen, ohne Rücksicht auf ausdrückliche. */
const derivedPaths = (def: SymbolDefinition): readonly Path[] =>
  resolvePotentialPaths(withoutPassages(def));

const directed = ([a, b]: Path): string => `${a}\u0000${b}`;
const undirected = ([a, b]: Path): string => (a < b ? directed([a, b]) : directed([b, a]));

function samePaths(a: readonly Path[], b: readonly Path[]): boolean {
  const keys = new Set(a.map(directed));
  return a.length === b.length && b.every((p) => keys.has(directed(p)));
}

/** Kontaktart je Durchgang einschalten (Vorschlag aus dem bisherigen Stand) oder wieder ausschalten. */
export function setPerPathContactKinds(def: SymbolDefinition, on: boolean): SymbolDefinition {
  if (on === (def.pathContactKinds !== undefined)) return def;
  if (on) {
    return {
      ...def,
      potentialPaths: resolvePotentialPaths(def),
      pathContactKinds: proposePathContactKinds(def),
    };
  }
  if (samePaths(def.potentialPaths ?? [], derivedPaths(def))) return withoutPassages(def);
  const { pathContactKinds: _kinds, ...rest } = def;
  return rest;
}

/** Kontaktart eines Durchgangs (Index in `potentialPaths`). */
export function setPathContactKind(
  def: SymbolDefinition,
  index: number,
  kind: PathContactKind,
): SymbolDefinition {
  if (def.pathContactKinds === undefined || def.pathContactKinds[index] === kind) return def;
  return { ...def, pathContactKinds: def.pathContactKinds.map((k, i) => (i === index ? kind : k)) };
}

/**
 * Führt die Durchgänge nach einer Änderung an Anschlüssen oder Funktion nach. Nur bei Kontaktart je Durchgang und nur,
 * solange die Liste der Ableitung entspricht oder sich nichts ableiten lässt (waagerecht gedrehtes Symbol); eine
 * abweichende Liste aus einer Bibliothek bleibt. Vorhandene Durchgänge behalten ihre Kontaktart.
 */
export function followPassages(
  before: SymbolDefinition,
  after: SymbolDefinition,
): SymbolDefinition {
  const { potentialPaths, pathContactKinds } = after;
  if (before.pathContactKinds === undefined) return after;
  if (potentialPaths === undefined || pathContactKinds === undefined) return after;
  if (before.connections === after.connections && before.functionKind === after.functionKind) {
    return after;
  }
  const previous = derivedPaths(before);
  if (previous.length > 0 && !samePaths(before.potentialPaths ?? [], previous)) return after;
  if (PotentialPathRules[after.functionKind].behavior !== 'passThrough') {
    // Von einem Schaltglied zu etwas anderem: Durchgänge blieben sonst unsichtbar zurück.
    const switching = PotentialPathRules[before.functionKind].behavior === 'passThrough';
    return switching ? withoutPassages(after) : after;
  }

  const bare = withoutPassages(after);
  const derived = resolvePotentialPaths(bare);
  const proposed = proposePathContactKinds(bare);
  const known = new Map(potentialPaths.map((p, i) => [undirected(p), pathContactKinds[i]]));
  const used = new Set(derived.flat());
  const kept = potentialPaths.filter((p) => !p.some((id) => used.has(id)));
  const paths = [...derived, ...kept];
  return {
    ...after,
    potentialPaths: paths,
    pathContactKinds: paths.map((p, i) => known.get(undirected(p)) ?? proposed[i] ?? 'NO'),
  };
}
