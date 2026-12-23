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
import { symbols as fluidSources } from '../libraries/fluid/sources/index';
import { symbols as fluidMachines } from '../libraries/fluid/machines/index';
import { symbols as fluidCylinders } from '../libraries/fluid/cylinders/index';
import { symbols as fluidDirectional } from '../libraries/fluid/directional/index';
import { symbols as fluidPressure } from '../libraries/fluid/pressure/index';
import { symbols as fluidFlow } from '../libraries/fluid/flow/index';
import { symbols as fluidConditioning } from '../libraries/fluid/conditioning/index';
import { symbols as fluidInstruments } from '../libraries/fluid/instruments/index';
import { symbols as processVessels } from '../libraries/process/vessels/index';
import { symbols as processExchangers } from '../libraries/process/exchangers/index';
import { symbols as processMachines } from '../libraries/process/machines/index';
import { symbols as processValves } from '../libraries/process/valves/index';
import { symbols as processInstruments } from '../libraries/process/instruments/index';
import { symbols as processGeneral } from '../libraries/process/general/index';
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

export const fluidLibrary = assemble(fluid, [
  ...fluidSources,
  ...fluidMachines,
  ...fluidCylinders,
  ...fluidDirectional,
  ...fluidPressure,
  ...fluidFlow,
  ...fluidConditioning,
  ...fluidInstruments,
]);
export const processLibrary = assemble(processEngineering, [
  ...processVessels,
  ...processExchangers,
  ...processMachines,
  ...processValves,
  ...processInstruments,
  ...processGeneral,
]);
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
