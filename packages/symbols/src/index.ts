// Öffentliche API von @ecad/symbols: mitgelieferte Bibliothek, Katalog, SVG-Ausgabe, Strukturprüfung.
export { BuiltinLibraryId, builtinLibrary, builtinSymbolsByCategory } from './library';
export {
  BuiltinLibraryIds,
  buildingLibrary,
  builtinLibraries,
  fluidLibrary,
  processLibrary,
} from './libraries';
export { createSymbolCatalog } from './catalog';
export {
  hasUncertainNames,
  resolveFunctionSymbols,
  type FunctionSymbolChoice,
  type FunctionSymbolLookup,
} from './functionSymbols';
export {
  catalogToSvg,
  symbolBounds,
  symbolSvgElements,
  symbolToSvg,
  type CatalogSvgOptions,
  type SymbolBounds,
  type SymbolSvgOptions,
} from './svg';
export { checkSymbolDefinition, checkSymbolLibrary } from './check';
export * from './editor/index';
