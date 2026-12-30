import type { Color, EntityId, FontKey, LineType, TextHAlign, TextVAlign } from './document';
import type { AngleMdeg, Coord, Point } from './geometry';
import type { EmbeddedImage, TemplateImageGraphic } from './images';
import { TitleBlockRevisionSources, type TitleBlockRevisionSource } from './revision';

/**
 * Rahmen- und Schriftfeld-Vorlagen als eigenes, offenes JSON-Format
 * (docs/adr/0012-schriftfeld-vorlagen-format.md). Kein Herstellerformat.
 *
 * - Eine Vorlage passt zu JEDEM Seitenformat: Rahmen über Ränder relativ zum Blatt, Schriftfeld
 *   rechts unten verankert, Feldeinteilung (Zonen) über Anzahl Spalten/Zeilen oder Zielbreite.
 * - Gespeichert wird die Vorlage im Projekt (Tabelle `title_block_template`, Spalte `definition`
 *   = `TitleBlockDefinition` als JSON). Projekte sind damit eigenständig: eine neuere App-Version
 *   verändert das Aussehen alter Projekte nicht.
 * - Austausch als Datei `*.ecadframe.json` = `TitleBlockTemplateFile`.
 */

/** Formatkennung und -version des JSON. Neue Versionen nur additiv oder mit Migration in core. */
export const TitleBlockFormat = {
  id: 'ecad-studio.title-block',
  version: 1,
  /** M15: Austauschdatei mit Bildern. Ohne Bilder wird weiter `version` geschrieben (ADR 0095). */
  fileVersion: 2,
  fileExtension: 'ecadframe.json',
} as const;

/**
 * Quellen für Platzhalterfelder. Auflösung in core (`resolveTitleBlockField`), nie gespeichert.
 * - `project.name`, `project.description`: aus ProjectInfo
 * - `project.property.<key>`: Projekteigenschaft
 * - `page.number`, `page.title`, `page.designation` (z. B. `=A1+S1/3`), `page.kind`, `page.format`
 * - `page.index`, `page.count`: laufende Blattnummer im Projekt / Gesamtzahl Blätter
 * - `structure.function`, `structure.functionDescription`, `structure.location`,
 *   `structure.locationDescription`
 * - `page.field.<key>`: seitenspezifischer Wert aus `Page.fieldValues`
 * - `revision.*`, `page.revision.*`, `project.revision.*`: Revisionen (revision.ts, ADR 0060)
 * Unbekannte Quelle → leerer Text (Vorlage bleibt ladbar), core meldet eine Warnung.
 */
export const TitleBlockFieldSources = [
  'project.name',
  'project.description',
  'page.number',
  'page.title',
  'page.designation',
  'page.kind',
  'page.format',
  'page.index',
  'page.count',
  'structure.function',
  'structure.functionDescription',
  'structure.location',
  'structure.locationDescription',
  ...TitleBlockRevisionSources,
] as const;
export type TitleBlockFixedFieldSource = (typeof TitleBlockFieldSources)[number];
/** Feste Quelle oder parametrisierte Quelle `project.property.<key>` / `page.field.<key>`. */
export type TitleBlockFieldSource =
  | TitleBlockFixedFieldSource
  | TitleBlockRevisionSource
  | `project.property.${string}`
  | `page.field.${string}`;

/** Statische Grafik in Vorlagen (lokale Koordinaten, 1/100 mm, y nach unten). */
export type TemplateGraphic =
  | TemplateImageGraphic
  | {
      readonly kind: 'line';
      readonly start: Point;
      readonly end: Point;
      readonly width: Coord;
      readonly lineType: LineType;
    }
  | {
      readonly kind: 'rectangle';
      readonly origin: Point;
      readonly width: Coord;
      readonly height: Coord;
      readonly lineWidth: Coord;
      readonly fill: Color | null;
    }
  | {
      readonly kind: 'text';
      readonly position: Point;
      /** Fester Beschriftungstext. Sprachabhängige Beschriftung: `labelKey` (i18n), sonst `content`. */
      readonly content: string;
      readonly labelKey: string | null;
      readonly height: Coord;
      readonly rotation: AngleMdeg;
      readonly hAlign: TextHAlign;
      readonly vAlign: TextVAlign;
      readonly font: FontKey;
    };

/** Platzhalterfeld im Schriftfeld. */
export interface TemplateField {
  /** Eindeutig innerhalb der Vorlage, z. B. 'title'. */
  readonly key: string;
  readonly source: TitleBlockFieldSource;
  readonly position: Point;
  readonly height: Coord;
  readonly hAlign: TextHAlign;
  readonly vAlign: TextVAlign;
  readonly font: FontKey;
  /** Maximale Breite; längerer Text wird horizontal gestaucht (nie abgeschnitten). `null` = unbegrenzt. */
  readonly maxWidth: Coord | null;
}

/** Rahmen relativ zum Blatt. */
export interface FrameDefinition {
  /** Abstand der Rahmenlinie zum Blattrand. */
  readonly margins: {
    readonly left: Coord;
    readonly top: Coord;
    readonly right: Coord;
    readonly bottom: Coord;
  };
  readonly lineWidth: Coord;
  /**
   * Feldeinteilung (Koordinatenfelder am Rahmen). `null` = keine.
   * `targetSize`: Zielweite eines Feldes; Anzahl = round(Rahmenlänge / targetSize), mind. 1.
   * Beschriftung: Spalten 1, 2, 3 …; Zeilen A, B, C … (Regeln in rules/, standards-expert).
   */
  readonly zones: {
    readonly targetSize: Coord;
    /** Breite des Beschriftungsstreifens zwischen äußerer und innerer Rahmenlinie. */
    readonly stripWidth: Coord;
    readonly textHeight: Coord;
    /**
     * M4 (optional, ADR 0025): feste Anzahl Spalten (= Strompfade) statt Berechnung aus `targetSize`,
     * `CrossReferenceLimits.columnCountMin..columnCountMax`, auch ungerade. Fehlt = bisherige Regel.
     * Additiv ohne Migration (Vorlagen liegen als JSON im Projekt; `formatVersion` bleibt 1).
     */
    readonly columnCount?: number;
  } | null;
}

/** Schriftfeld; Ursprung (0,0) ist seine linke obere Ecke, verankert an der inneren Rahmenecke rechts unten. */
export interface TitleBlockDefinition {
  readonly format: typeof TitleBlockFormat.id;
  readonly formatVersion: number;
  readonly frame: FrameDefinition;
  readonly titleBlock: {
    readonly width: Coord;
    readonly height: Coord;
    readonly graphics: readonly TemplateGraphic[];
    readonly fields: readonly TemplateField[];
  };
}

/** Vorlage als Entität im Projekt. */
export interface TitleBlockTemplate {
  readonly id: EntityId;
  readonly name: string;
  /** Mitgelieferte Vorlage (nicht änderbar, nur kopierbar) oder `null` für eigene. */
  readonly builtinKey: string | null;
  readonly definition: TitleBlockDefinition;
}

/** Austauschdatei `*.ecadframe.json`. */
export interface TitleBlockTemplateFile {
  readonly format: typeof TitleBlockFormat.id;
  readonly formatVersion: number;
  readonly name: string;
  readonly definition: TitleBlockDefinition;
  /** M15 (optional): Daten aller Bilder der Vorlage. */
  readonly images?: readonly EmbeddedImage[] | undefined;
}

export const TitleBlockLimits = {
  nameMaxLength: 100,
  maxGraphics: 2_000,
  maxFields: 200,
  /** Maximale Dateigröße beim Import (Bytes). */
  maxFileBytes: 1_000_000,
  /** M15: Grenze einer Datei mit Bildern (8 MB Bilder als Base64). */
  maxFileBytesWithImages: 12 * 1024 * 1024,
} as const;
