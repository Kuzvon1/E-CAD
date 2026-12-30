import type { EntityId } from './document';
import type { EcadResult } from './errors';
import type { DeflateFunction, PdfBookmark, PdfFontProgram, PdfMetadata } from './exportFormats';
import type { ImageBytesProvider } from './images';
import type { PageDisplayList } from './render';
import type { ProjectPageOrder } from './reportTemplates';
import type { DocumentState } from './commands';
import type { Language } from './project';

/**
 * Export von Projektseiten als PDF, DXF, SVG und PNG (M9). Entscheidung:
 * docs/adr/0051-projektexport-pdf-und-bilder.md, 0052 (DXF), 0055 (Worker).
 *
 * Ein Auftrag läuft in Schritten, damit weder Oberfläche noch Main lange stehen: `begin` (Dialog, Token) →
 * `append` (höchstens `maxPagesPerAppend` Seiten) → `finish` bzw. `cancel`. Der Renderer hält beim Start den
 * `DocumentState` fest (unveränderlich); spätere Änderungen wirken nicht auf den laufenden Auftrag.
 */

export const ExportTargets = ['pdf', 'dxf', 'svg', 'png'] as const;
export type ExportTarget = (typeof ExportTargets)[number];

/** Auflösungen für PNG (Punkte je Zoll). */
export const PngResolutions = [96, 150, 300, 600] as const;
export type PngResolution = (typeof PngResolutions)[number];

export const ExportJobLimits = {
  /** Gemessen mit 20 000 Blättern: rund 56 MB PDF, Main je `append` unter 100 ms (M12). */
  maxPages: 20_000,
  maxPagesPerAppend: 20,
  /** Je `append`; je Seite gilt zusätzlich `PdfLimits.maxCommandsPerPage`. */
  maxCommandsPerAppend: 500_000,
  /** PNG: Breite × Höhe; darüber sperrt der Dialog die Auflösung (A0 mit 600 dpi). */
  maxPngPixels: 150_000_000,
  maxPngBytes: 256 * 1024 * 1024,
  /** Ohne `append`/`finish` verfällt der Auftrag. */
  tokenTtlMs: 10 * 60 * 1000,
  /** Dateiname je Seite ohne Endung; Main hängt bei Gleichheit `_2`, `_3` … an (ohne Groß-/Kleinschreibung). */
  fileNamePattern: '^[^\\\\/:*?"<>|\\x00-\\x1f]{1,100}$',
} as const;

/** Lesezeichenbaum: Verschachtelung und Gesamtzahl. */
export const PdfBookmarkLimits = {
  maxDepth: 12,
  maxTotal: 10_000,
} as const;

/**
 * reports `buildProjectBookmarks`: Reihenfolge und `pageIndex` nach `order` (Index = Position in `order.entries`).
 * Berichte vorn und hinten je ein Eintrag auf ihrer ersten Seite; dazwischen der Seitenbaum
 * (`buildPageTree`): Strukturknoten (Kennzeichen und Beschreibung) mit den Seiten (`3 Titel`) als Kindern. Ein
 * Strukturknoten zeigt auf seine erste Seite. Knoten ohne Seiten entfallen.
 */
export type BuildProjectBookmarks = (
  state: DocumentState,
  order: ProjectPageOrder,
  options: {
    readonly language: Language;
    /** Titel eines Berichts, wie im Seitenbaum angezeigt. */
    readonly reportTitle: (definitionId: EntityId) => string;
  },
) => readonly PdfBookmark[];

/** io: PDF seitenweise schreiben. `writePdf` nutzt denselben Weg und bleibt bytegleich zu M5–M8. */
export interface PdfWriterSession {
  /** Übersetzt und komprimiert die Seite sofort; die Display-Liste wird danach nicht mehr gebraucht. */
  addPage(page: PageDisplayList): EcadResult<null>;
  /** Genau einmal. Ohne Seiten → `VALIDATION_FAILED`. */
  finish(bookmarks: readonly PdfBookmark[]): EcadResult<Uint8Array>;
}

/**
 * io `createPdfWriter`. M15 (optional, ADR 0093, 0094): `pageIds` nennt alle Seiten der Datei in Reihenfolge; damit löst
 * `addPage` Sprünge sofort auf und lässt solche ohne Ziel weg. Ohne `pageIds` entstehen keine. Ohne Sprünge und Bilder ist
 * die Datei bytegleich zu vorher.
 */
export type CreatePdfWriter = (options: {
  readonly metadata: PdfMetadata;
  readonly font: PdfFontProgram;
  readonly subsetFont: boolean;
  readonly deflate: DeflateFunction | null;
  readonly pageIds?: readonly string[] | undefined;
  readonly images?: ImageBytesProvider | undefined;
}) => EcadResult<PdfWriterSession>;

/** io `validateDisplayPages`: strenge Prüfung der Seiten eines `append` (gleiche Regeln wie `report:export-pdf`). */
export type ValidateDisplayPages = (payload: unknown) => EcadResult<readonly PageDisplayList[]>;

/** Auswahl im Dialog „Seiten exportieren“; `all` = Projektseiten und Berichtsseiten in Blattreihenfolge. */
export type ExportPageSelection =
  | { readonly type: 'all' }
  | { readonly type: 'current' }
  | { readonly type: 'pages'; readonly pageIds: readonly EntityId[] };
