/**
 * Große Tabellen nicht bei jeder Änderung kopieren (M12: ein Ziehschritt kopierte 76 000 Seitenobjekte).
 * Ersetzt eine Änderung nur vorhandene Einträge, entsteht eine Sicht aus der unveränderten Grundtabelle und den
 * ersetzten Werten; Reihenfolge, Größe und Schlüssel bleiben gleich. Alles andere liefert eine echte Kopie.
 */

/** Darunter ist Kopieren billig und eine echte `Map` einfacher. */
export const PatchThreshold = 20_000;
/** Darüber wird wieder kopiert, damit die Ersetzungen nicht beliebig wachsen. */
export const PatchLimit = 2_000;

/**
 * Nur lesend. Abgeleitet von `Map`, damit `instanceof Map`, `new Map(…)` und Vergleiche wie gewohnt wirken;
 * die geerbte Tabelle selbst bleibt leer.
 */
class PatchedMap<K, V> extends Map<K, V> {
  readonly #base: ReadonlyMap<K, V>;
  readonly #patch: ReadonlyMap<K, V>;

  constructor(base: ReadonlyMap<K, V>, patch: ReadonlyMap<K, V>) {
    super();
    this.#base = base;
    this.#patch = patch;
  }

  static of<K, V>(source: ReadonlyMap<K, V>, changes: ReadonlyMap<K, V>): PatchedMap<K, V> {
    if (!(source instanceof PatchedMap)) return new PatchedMap(source, changes);
    const previous = source as PatchedMap<K, V>;
    const patch = new Map(previous.#patch);
    for (const [key, value] of changes) patch.set(key, value);
    return new PatchedMap(previous.#base, patch);
  }

  get patched(): number {
    return this.#patch.size;
  }

  override get size(): number {
    return this.#base.size;
  }

  override get(key: K): V | undefined {
    return this.#patch.get(key) ?? this.#base.get(key);
  }

  override has(key: K): boolean {
    return this.#base.has(key);
  }

  override *entries(): MapIterator<[K, V]> {
    const patch = this.#patch;
    for (const entry of this.#base) {
      const value = patch.get(entry[0]);
      yield value === undefined ? entry : [entry[0], value];
    }
  }

  override keys(): MapIterator<K> {
    return this.#base.keys();
  }

  override *values(): MapIterator<V> {
    const patch = this.#patch;
    for (const [key, value] of this.#base) yield patch.get(key) ?? value;
  }

  override [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }

  override forEach(
    callback: (value: V, key: K, map: Map<K, V>) => void,
    thisArgument?: unknown,
  ): void {
    for (const [key, value] of this.entries()) callback.call(thisArgument, value, key, this);
  }

  override set(): this {
    throw new Error('PatchedMap is read-only');
  }

  override delete(): boolean {
    throw new Error('PatchedMap is read-only');
  }

  override clear(): void {
    throw new Error('PatchedMap is read-only');
  }
}

export function isPatched(map: ReadonlyMap<unknown, unknown>): boolean {
  return map instanceof PatchedMap;
}

/**
 * Sicht auf `source` mit ersetzten Werten, oder `null`, wenn kopiert werden soll (kleine Tabelle, Einfügen,
 * Löschen, zu viele Ersetzungen).
 */
export function patchExisting<K, V extends object>(
  source: ReadonlyMap<K, V>,
  changes: ReadonlyMap<K, V | null>,
): ReadonlyMap<K, V> | null {
  if (source.size < PatchThreshold || changes.size > PatchLimit) return null;
  for (const [key, value] of changes) {
    if (value === null || !source.has(key)) return null;
  }
  const next = PatchedMap.of(source, changes as ReadonlyMap<K, V>);
  return next.patched > PatchLimit ? null : next;
}
