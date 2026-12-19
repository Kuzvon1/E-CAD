import { createSymbolCatalog } from '@ecad/symbols';
import type {
  EcadResult,
  SymbolCatalog,
  SymbolLibraryFile,
  SymbolLibraryInfo,
  Unsubscribe,
} from '@ecad/core/contracts';

/**
 * Katalog der Sitzung: mitgelieferte Bibliothek (Teil des Renderer-Bundles) plus importierte
 * Bibliotheksdateien (nur für die laufende Sitzung, ADR 0014). Meldet Änderungen für die Oberfläche.
 */
export class CatalogStore {
  readonly catalog: SymbolCatalog;
  #version = 0;
  readonly #listeners = new Set<() => void>();

  constructor(catalog: SymbolCatalog = createSymbolCatalog()) {
    this.catalog = catalog;
  }

  /** Fügt eine (in Main bereits geprüfte) Bibliothek hinzu; der Katalog prüft erneut. */
  addLibrary(file: SymbolLibraryFile): EcadResult<SymbolLibraryInfo> {
    const result = this.catalog.addLibrary(file);
    if (result.ok) {
      this.#version += 1;
      for (const listener of [...this.#listeners]) listener();
    }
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
