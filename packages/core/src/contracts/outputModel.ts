import type { EcadRendererApiM12 } from './delivery';
import type { EcadImageApi, ImageIpcInvokeChannel, ImageIpcInvokeMap } from './images';
import type { EcadPrintApi, PrintIpcInvokeChannel, PrintIpcInvokeMap } from './printing';
import type { EcadResult } from './errors';
import type {
  EcadUserLibraryApi,
  LibraryIpcInvokeChannel,
  LibraryIpcInvokeMap,
} from './userLibraries';

/**
 * Bedienung, IPC und Integration zu M15. Fachliche Contracts: `images.ts`, `pdfLinks.ts`, `printing.ts`,
 * `templateEditor.ts`, `userLibraries.ts`, `pageTabs.ts`.
 *
 * Schon eingetragen (optional, ohne Folgen für vorhandenen Code): `PageDisplayList.links`, `SceneContext.links`,
 * `ReportRow.targets`, `ReportFormatOptions.links`, `ReportPageLayout.links`, `CreatePdfWriter` (`pageIds`, `images`),
 * `ClipboardPayload.images`, `TitleBlockTemplateFile.images`, `ProjectJsonContent.images`.
 * Bis T1 lehnen die Prüfungen in core die Bilder in Dateien noch ab.
 *
 * Integrationsliste, vom architect freigegeben. Alles hier bricht erschöpfende Tabellen und gehört deshalb in T1:
 *   document.ts            – `PageObject` um `ImageObject`, `PageObjectKinds` um `image` am Ende
 *   titleBlock.ts          – `TemplateGraphic` um `TemplateImageGraphic`; `TitleBlockFormat.fileVersion` 2 (Datei mit
 *                            Bildern), gelesen werden 1 und 2; `TitleBlockLimits.maxFileBytesWithImages` 12 MB
 *   render.ts              – `DrawCommand` um `ImageDrawCommand`
 *   macro.ts               – `MacroFormat.version` 3; geschrieben wird 3 nur mit Bildern, sonst 2; gelesen 1 bis 3
 *   projectJson.ts         – `ProjectJsonDocumentVersion` 13, Ordner `images/`
 *   documentPersistence.ts – `ProjectDocumentSession` erweitert `ImageStore`
 *   revision.ts            – `ArchivedStateStore.putState` mit drittem Wert `imageHashes`
 *   qualityIpc.ts          – Ergebnis von `packState` um `imageHashes`
 *   exchangeIpc.ts         – `ExportBeginRequest.imageHashes`, `.pageIds` (nur PDF)
 *   ioWorker.ts            – `IoWorkerTaskMap` erweitert `ImageWorkerTaskMap`, `PrintWorkerTaskMap`,
 *                            `LibraryWorkerTaskMap`; `pdfBegin` um `pageIds` und `images`, `writeSvg` um `images`
 *   documentIpc.ts         – `EditorMenuCommands` um `...OutputMenuCommands`
 *   shortcuts.ts           – `file.print`, `view.nextTab`, `view.previousTab`, `view.closeTab`
 *   delivery.ts            – `SelfTestChecks` um `print` am Ende
 */

/**
 * Menü-IDs `file.print`, `insert.image`, `view.nextTab`, `view.previousTab`, `view.closeTab`, `tools.symbolLibraries`.
 * Der Schriftfeld-Editor öffnet aus dem Fenster „Vorlagen“, die Makropflege aus der Makrobibliothek.
 */
export const OutputMenuCommands = [
  'print',
  'insertImage',
  'nextTab',
  'previousTab',
  'closeTab',
  'manageSymbolLibraries',
] as const;
export type OutputMenuCommand = (typeof OutputMenuCommands)[number];

export type OutputIpcInvokeChannel =
  ImageIpcInvokeChannel | PrintIpcInvokeChannel | LibraryIpcInvokeChannel;
export type OutputIpcInvokeMap = ImageIpcInvokeMap & PrintIpcInvokeMap & LibraryIpcInvokeMap;
export type OutputIpcRequestValidators = {
  readonly [C in OutputIpcInvokeChannel]: (
    payload: unknown,
  ) => EcadResult<OutputIpcInvokeMap[C]['request']>;
};

/** Renderer-API ab M15 (`window.ecad`, `global.d.ts`). */
export interface EcadRendererApiM15 extends EcadRendererApiM12 {
  readonly images: EcadImageApi;
  readonly print: EcadPrintApi;
  readonly userLibraries: EcadUserLibraryApi;
}

/** Mediane auf dem Entwicklungsrechner. Bis zur ersten Messung Annahmen, soweit nicht anders genannt. */
export const OutputBudget = {
  /** Projekt-PDF des Lasttests, rund 8 500 Blätter; ohne Sprünge gemessen 17 s (M12). */
  projectPdfMs: 30_000,
  projectPdfBytes: 80 * 1024 * 1024,
  /** Druckdatei mit 100 Blättern A3. */
  print100Ms: 5_000,
  /** Bild mit 12 Megapixeln prüfen und bereinigen, im Worker. */
  readImageMs: 1_000,
  /** Reiter wechseln auf eine Seite mit 500 Objekten. */
  switchTabMs: 100,
  /** 20 Bibliotheken mit je 1 MB nach dem ersten Bild. */
  loadLibrariesMs: 1_500,
} as const;
