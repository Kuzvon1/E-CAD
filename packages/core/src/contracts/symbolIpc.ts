import type { EcadRendererApi } from './documentIpc';
import type { EcadResult } from './errors';
import type { EmptyPayload } from './ipc';
import type { SymbolLibraryFile } from './symbol';

/**
 * IPC-Erweiterung M2: Symbolbibliotheken (docs/adr/0014-symbolformat-und-speicherung.md).
 *
 * Eigene Kanalgruppe mit eigener Validator-Map, damit die Gruppen aus ipc.ts und documentIpc.ts
 * unverändert bleiben. Main MUSS alle drei Gruppen vollständig registrieren. Es gelten alle Regeln aus
 * ipc.ts (Renderer nicht vertrauenswürdig, Dateipfade nur aus Main-Dialogen, Antworten als EcadResult).
 *
 * - Die mitgelieferte Bibliothek ist Teil des Renderer-Bundles (packages/symbols) und braucht keine IPC.
 * - Import: Main öffnet den Dialog, liest `*.ecadlib.json` (≤ `SymbolLimits.libraryFileMaxBytes`),
 *   prüft mit core (`validateSymbolLibraryFile`) und liefert die geprüfte Datei. Der Renderer fügt sie
 *   dem Katalog hinzu (nur für die laufende Sitzung; ein dauerhafter Benutzerordner folgt später).
 * - Export: Renderer übergibt eine Bibliotheksdatei (z. B. Projektsymbole aus dem Symbol-Editor),
 *   Main prüft erneut und schreibt sie über den Speichern-Dialog.
 */

export const SymbolIpcInvokeChannels = {
  symbolLibraryImport: 'symbol-library:import',
  symbolLibraryExport: 'symbol-library:export',
} as const;

export type SymbolIpcInvokeChannel =
  (typeof SymbolIpcInvokeChannels)[keyof typeof SymbolIpcInvokeChannels];

export interface SymbolLibraryExportRequest {
  readonly file: SymbolLibraryFile;
}

export interface SymbolIpcInvokeMap {
  'symbol-library:import': { request: EmptyPayload; response: SymbolLibraryFile };
  'symbol-library:export': { request: SymbolLibraryExportRequest; response: null };
}

export type SymbolIpcRequest<C extends SymbolIpcInvokeChannel> = SymbolIpcInvokeMap[C]['request'];
export type SymbolIpcResponse<C extends SymbolIpcInvokeChannel> = EcadResult<
  SymbolIpcInvokeMap[C]['response']
>;

/** Laufzeitvalidierung in Main, vollständig je Kanal. Bibliotheksinhalt prüft core. */
export type SymbolIpcRequestValidators = {
  readonly [C in SymbolIpcInvokeChannel]: (payload: unknown) => EcadResult<SymbolIpcRequest<C>>;
};

export interface EcadSymbolLibraryApi {
  /** Fehler: CANCELLED, FILE_ACCESS_DENIED, INVALID_SYMBOL_LIBRARY. */
  importLibrary(): Promise<SymbolIpcResponse<'symbol-library:import'>>;
  /** Fehler: CANCELLED, VALIDATION_FAILED, INVALID_SYMBOL_LIBRARY, SAVE_FAILED. */
  exportLibrary(
    request: SymbolLibraryExportRequest,
  ): Promise<SymbolIpcResponse<'symbol-library:export'>>;
}

/**
 * Renderer-API ab M2. Der Preload exponiert dieses Objekt (eingefroren) als `window.ecad`;
 * `global.d.ts` typisiert `window.ecad` ab M2 als `EcadRendererApiM2`.
 */
export interface EcadRendererApiM2 extends EcadRendererApi {
  readonly symbolLibrary: EcadSymbolLibraryApi;
}
