import type { DocumentSnapshot, EntityId } from './document';
import type { DocumentState } from './commands';
import type { EcadResult } from './errors';
import type { EmbeddedImage } from './images';
import type { Macro, MacroNotice } from './macro';
import type { SymbolDefinition, SymbolLibraryFile, SymbolLibraryInfo } from './symbol';

/**
 * Dauerhafte Symbolbibliotheken und Makropflege (M15). Entscheidungen: docs/adr/0097-bibliotheken-im-benutzerordner.md,
 * 0098-makros-bearbeiten.md. Dateien liegen nur im Benutzerordner, nie im Projekt.
 */

// --- Symbolbibliotheken: `<userData>/symbol-libraries/<libraryId>.ecadlib.json` ------------------------------

export const UserLibraryLimits = {
  maxLibraries: 200,
  /** Summe aller Dateien, die beim Start geladen werden. */
  maxTotalBytes: 128 * 1024 * 1024,
} as const;

export interface UserLibraryListing {
  readonly libraries: readonly (SymbolLibraryInfo & {
    /** SHA-256 der Datei; Grundlage für „inzwischen geändert“. */
    readonly checksum: string;
  })[];
  /** Beschädigt, zu groß, Verknüpfung, mitgelieferte oder doppelte Kennung. Die Dateien bleiben liegen. */
  readonly invalidFiles: readonly { readonly fileName: string; readonly reason: string }[];
}

/** Vergleich vor dem Ersetzen; Versionen nach SemVer. */
export type LibraryReplaceKind = 'new' | 'same' | 'newer' | 'older' | 'sameVersionDifferent';

export const LibraryIpcInvokeChannels = {
  listLibraries: 'user-library:list',
  getLibrary: 'user-library:get',
  pickLibrary: 'user-library:pick',
  storeLibrary: 'user-library:store',
  removeLibrary: 'user-library:remove',
  getMacroDraft: 'macro-draft:get',
  saveMacroDraft: 'macro-draft:save',
  discardMacroDraft: 'macro-draft:discard',
} as const;
export type LibraryIpcInvokeChannel =
  (typeof LibraryIpcInvokeChannels)[keyof typeof LibraryIpcInvokeChannels];

export interface LibraryIpcInvokeMap {
  /** Liest nach dem ersten Bild, im Worker; hält weder Start noch Fenster auf. */
  'user-library:list': { request: undefined; response: UserLibraryListing };
  'user-library:get': { request: { readonly libraryId: string }; response: SymbolLibraryFile };
  /** Dialog und Prüfung, speichert noch nichts. Mitgelieferte Kennungen → `builtinId`. */
  'user-library:pick': {
    request: undefined;
    response: {
      readonly file: SymbolLibraryFile;
      readonly replaces: LibraryReplaceKind;
      readonly currentVersion: string | null;
      /** Für `user-library:store`. */
      readonly currentChecksum: string | null;
    };
  };
  /**
   * Atomar. `expectedChecksum`: Stand, den der Anwender gesehen hat; `null` = es gab keine Datei. Passt er nicht →
   * `libraryChanged`, nichts geschrieben. Die ersetzte Fassung geht in den Papierkorb.
   */
  'user-library:store': {
    request: { readonly file: SymbolLibraryFile; readonly expectedChecksum: string | null };
    response: { readonly checksum: string };
  };
  /** In den Papierkorb. Benutzte Symbole bleiben im Projekt, weil dort eine Kopie liegt. */
  'user-library:remove': { request: { readonly libraryId: string }; response: null };
  'macro-draft:get': { request: { readonly macroId: string }; response: MacroDraft | null };
  'macro-draft:save': { request: { readonly draft: MacroDraft }; response: null };
  'macro-draft:discard': { request: { readonly macroId: string }; response: null };
}

export type EcadUserLibraryApi = {
  readonly [K in keyof typeof LibraryIpcInvokeChannels]: (
    request: LibraryIpcInvokeMap[(typeof LibraryIpcInvokeChannels)[K]]['request'],
  ) => Promise<EcadResult<LibraryIpcInvokeMap[(typeof LibraryIpcInvokeChannels)[K]]['response']>>;
};

/** Symbol in eine eigene Bibliothek legen (packages/symbols, rein). Erhöht die letzte Stelle der Version. */
export type PutSymbolIntoLibrary = (
  library: SymbolLibraryFile,
  symbol: SymbolDefinition,
  options: { readonly replace: boolean },
) => EcadResult<SymbolLibraryFile>;

export interface LibraryWorkerTaskMap {
  readSymbolLibrary: {
    input: { readonly bytes: Uint8Array; readonly unknownFields: 'reject' | 'strip' };
    output: { readonly file: SymbolLibraryFile; readonly checksum: string };
  };
}

// --- Makros --------------------------------------------------------------------------------------------------

/** Angaben ohne Zeichnung; Umbenennen und Verschieben schreiben dieselbe Datei neu. */
export type MacroDetailsPatch = Partial<
  Pick<Macro, 'name' | 'description' | 'category' | 'keywords' | 'placeholders' | 'valueSets'>
>;

/** Prüft wie `ValidateMacroFile`; Wertesätze verlieren Werte entfernter Platzhalter. */
export type UpdateMacroDetails = (macro: Macro, patch: MacroDetailsPatch) => EcadResult<Macro>;

/**
 * Makro als eigenes Dokument mit einer Seite, mit Marken statt Werten und unveränderten IDs. Es ist kein Projekt: keine
 * Sitzung in Main, kein Undo im Projekt, keine Kennzeichen aus dem Projekt.
 */
export interface MacroWorkshop {
  readonly snapshot: DocumentSnapshot;
  readonly pageId: EntityId;
  /** Vom Dokument nicht gehaltene Teile (Artikel nur aus Wertesätzen, Kabel ohne Linie, Bezugspunkt, Bilder). */
  readonly retained: {
    readonly source: Macro;
    readonly images: readonly EmbeddedImage[];
  };
}

export type OpenMacroWorkshop = (macro: Macro) => EcadResult<MacroWorkshop>;

/** Ohne Änderung gleich dem Ausgangsmakro (Test). Bindungen an gelöschte Objekte entfallen mit Hinweis. */
export type CloseMacroWorkshop = (
  workshop: MacroWorkshop,
  state: DocumentState,
) => EcadResult<{ readonly macro: Macro; readonly notices: readonly MacroNotice[] }>;

/** Zwischenstand gegen Absturz, `<userData>/macros/.drafts/<id>.json`. Entfällt beim Speichern und Verwerfen. */
export interface MacroDraft {
  readonly macro: Macro;
  /** SHA-256 der Makrodatei, von der die Bearbeitung ausging. */
  readonly baseChecksum: string;
  readonly savedAt: string;
}

export const MacroDraftIntervalMs = 2_000;
