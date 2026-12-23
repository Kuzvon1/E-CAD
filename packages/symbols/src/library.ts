import {
  SymbolLibraryFormat,
  type SymbolCategory,
  type SymbolDefinition,
  type SymbolLibraryFile,
} from '@ecad/core';
import manifest from '../library/manifest.json';
import { symbols as coils } from '../library/coils/index';
import { symbols as contacts } from '../library/contacts/index';
import { symbols as general } from '../library/general/index';
import { symbols as motors } from '../library/motors/index';
import { symbols as passive } from '../library/passive/index';
import { symbols as plc } from '../library/plc/index';
import { symbols as protection } from '../library/protection/index';
import { symbols as pushbuttons } from '../library/pushbuttons/index';
import { symbols as sensors } from '../library/sensors/index';
import { symbols as signaling } from '../library/signaling/index';
import { symbols as singleLine } from '../library/single-line/index';
import { symbols as switches } from '../library/switches/index';
import { symbols as terminals } from '../library/terminals/index';
import { symbols as transformers } from '../library/transformers/index';

/** Symbole je Kategorie-ID (Ordnername unter `library/`), in Reihenfolge des Kategorienbaums. */
export const builtinSymbolsByCategory: Readonly<Record<string, readonly SymbolDefinition[]>> = {
  general,
  contacts,
  switches,
  pushbuttons,
  coils,
  protection,
  motors,
  transformers,
  terminals,
  signaling,
  sensors,
  plc,
  passive,
  'single-line': singleLine,
};

/** ID der mitgelieferten Bibliothek. */
export const BuiltinLibraryId = manifest.libraryId;

const categories: readonly SymbolCategory[] = manifest.categories;

/** Die mitgelieferte Bibliothek, zusammengesetzt aus Manifest und den Kategorie-Ordnern. */
export const builtinLibrary: SymbolLibraryFile = {
  format: SymbolLibraryFormat.id,
  formatVersion: SymbolLibraryFormat.version,
  libraryId: manifest.libraryId,
  version: manifest.version,
  name: manifest.name,
  license: manifest.license,
  connectionGrid: manifest.connectionGrid,
  categories,
  symbols: categories.flatMap((c) => builtinSymbolsByCategory[c.id] ?? []),
};
