import {
  DisciplineLibraryIds,
  SymbolLibraryFormat,
  type SymbolDefinition,
  type SymbolLibraryFile,
} from '@ecad/core';
import building from '../libraries/building/manifest.json';
import fluid from '../libraries/fluid/manifest.json';
import processEngineering from '../libraries/process/manifest.json';
import { builtinLibrary } from './library';

type Manifest = Omit<SymbolLibraryFile, 'format' | 'formatVersion' | 'symbols'>;

function assemble(manifest: Manifest, symbols: readonly SymbolDefinition[]): SymbolLibraryFile {
  return {
    format: SymbolLibraryFormat.id,
    formatVersion: SymbolLibraryFormat.version,
    ...manifest,
    symbols,
  };
}

// Die Symbole folgen in M11: Gebäudeautomation mit den neuen Funktionsarten, Fluid und Verfahren mit T5.
export const fluidLibrary = assemble(fluid, []);
export const processLibrary = assemble(processEngineering, []);
export const buildingLibrary = assemble(building, []);

/**
 * Alle mitgelieferten Bibliotheken (ADR 0067), in Anzeigereihenfolge. Die erste ist `builtinLibrary`.
 * Ihre IDs sind für den Import gesperrt, keine lässt sich entfernen.
 */
export const builtinLibraries: readonly SymbolLibraryFile[] = [
  builtinLibrary,
  fluidLibrary,
  processLibrary,
  buildingLibrary,
];

export const BuiltinLibraryIds: readonly string[] = [
  builtinLibrary.libraryId,
  DisciplineLibraryIds.fluid,
  DisciplineLibraryIds.process,
  DisciplineLibraryIds.buildingAutomation,
];
