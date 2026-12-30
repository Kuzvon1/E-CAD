import { createSymbolCatalog } from '@ecad/symbols';
import type {
  EcadResult,
  SymbolCatalog,
  SymbolLibraryFile,
  SymbolLibraryInfo,
  Unsubscribe,
} from '@ecad/core/contracts';
import { getUserLibraries, subscribeUserLibraries } from '../libraries/userLibraryStore';

/**
 * Katalog der Sitzung: mitgelieferte Bibliothek (Teil des Renderer-Bundles) plus eigene Bibliotheken aus dem
 * Benutzerordner (ADR 0097). Meldet Änderungen für die Oberfläche.
 */
export class CatalogStore {
  readonly catalog: SymbolCatalog;
  #version = 0;
  readonly #listeners = new Set<() => void>();

  /** Kennungen, die aus dem Benutzerordner stammen. */
  #userIds: readonly string[] = [];
  #userFiles: readonly SymbolLibraryFile[] = [];

  constructor(catalog: SymbolCatalog = createSymbolCatalog()) {
    this.catalog = catalog;
    this.#syncUserLibraries();
    // Der Speicher lebt so lange wie das Fenster; die Anmeldung endet mit ihm.
    subscribeUserLibraries(() => {
      this.#syncUserLibraries();
    });
  }

  /** Eigene Bibliotheken auf den Stand des Benutzerordners bringen. */
  #syncUserLibraries(): void {
    const { files } = getUserLibraries();
    const unchanged =
      files.length === this.#userFiles.length && files.every((f, i) => f === this.#userFiles[i]);
    if (unchanged) return;
    for (const id of this.#userIds) this.catalog.removeLibrary(id);
    this.#userFiles = files;
    this.#userIds = files.filter((f) => this.catalog.addLibrary(f).ok).map((f) => f.libraryId);
    this.#changed();
  }

  #changed(): void {
    this.#version += 1;
    for (const listener of [...this.#listeners]) listener();
  }

  /** Fügt eine (in Main bereits geprüfte) Bibliothek hinzu; der Katalog prüft erneut. */
  addLibrary(file: SymbolLibraryFile): EcadResult<SymbolLibraryInfo> {
    const result = this.catalog.addLibrary(file);
    if (result.ok) this.#changed();
    return result;
  }

  readonly subscribe = (listener: () => void): Unsubscribe => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** Zählt Änderungen (für `useSyncExternalStore`). */
  readonly getVersion = (): number => this.#version;
}
