import {
  DisciplineLibraryIds,
  SymbolLibraryFormat,
  type SymbolDefinition,
  type SymbolLibraryFile,
} from '@ecad/core';
import building from '../libraries/building/manifest.json';
import { symbols as buildingMultiLine } from '../libraries/building/multi-line/index';
import { symbols as buildingSingleLine } from '../libraries/building/single-line/index';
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

// Fluid und Verfahren folgen mit M11 T5.
export const fluidLibrary = assemble(fluid, []);
export const processLibrary = assemble(processEngineering, []);
export const buildingLibrary = assemble(building, [...buildingSingleLine, ...buildingMultiLine]);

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
