import type { Command, DocumentState } from './commands';
import type { Color, EntityId, LineType, TextHAlign, TextVAlign } from './document';
import type { EcadResult } from './errors';
import type { Box, Point } from './geometry';
import type { PageDisplayList } from './render';

/**
 * DXF-Austausch (M9). Entscheidung: docs/adr/0052-dxf-austausch.md.
 *
 * Schreiben: Display-Liste → DXF (ASCII, AutoCAD-2000-Stand `AC1015`), eine Datei je Seite, nur Modellbereich.
 * Lesen: DXF → `DxfDrawing` (neutral, Zeichnungseinheiten, y nach oben) → core erzeugt Grafikobjekte.
 * DXF trägt keine elektrische Bedeutung: Der Import erzeugt nie Leitungen, Symbole oder Betriebsmittel.
 */

export const DxfVersion = 'AC1015' as const;

// ---------------------------------------------------------------------------
// Schreiben (io)
// ---------------------------------------------------------------------------

export interface DxfWriteOptions {
  /**
   * Layernamen je `DisplayItem.layerId`, vom Aufrufer übersetzt. Unzulässige Zeichen (`<>/\":;?*|=,` und
   * Gravis) ersetzt io durch `_`, gleiche Namen bekommen `_2`, `_3` … Ohne Layer: `frameLayerName`.
   */
  readonly layerNames: Readonly<Record<EntityId, string>>;
  readonly frameLayerName: string;
  /**
   * Ganzzahliger Faktor auf alle Längen (auch Texthöhen). 1 = Blattmaß in mm. Für „Montagefläche in wirklicher
   * Größe“ baut der Aufrufer die Zeichenfläche mit Maßstab 1:1 und lässt 1 stehen.
   */
  readonly scale: number;
}

/**
 * io `writeDxf`. Einheit Millimeter (`$INSUNITS` 4, `$MEASUREMENT` 1), y nach oben: `y = Blatthöhe − y`.
 * Koordinaten exakt als Dezimalzahl mit zwei Nachkommastellen, Winkel mit drei. Reihenfolge und Handles
 * fest, keine Zeitstempel: gleiche Eingabe → bytegleiche Ausgabe.
 * `line` → LINE, `polyline`/`rect` → LWPOLYLINE, `circle` → CIRCLE, `arc` → ARC (immer gegen den Uhrzeigersinn),
 * `text` → TEXT (Höhe = Versalhöhe, Breitenfaktor = `scaleX`), Füllung → HATCH `SOLID` vor der Kontur.
 * Das Blatt (`source.type = 'sheet'`) wird nicht geschrieben. Farben: nächste Farbe der Palette (1–255), Schwarz
 * und Weiß → 7. Zeichen außerhalb Windows-1252 als `\U+XXXX`, Zeilenende CRLF.
 */
export type WriteDxf = (page: PageDisplayList, options: DxfWriteOptions) => EcadResult<Uint8Array>;

// ---------------------------------------------------------------------------
// Lesen (io)
// ---------------------------------------------------------------------------

export const DxfImportLimits = {
  maxFileBytes: 50 * 1024 * 1024,
  /** Nach dem Auflösen der Blöcke; entspricht `PageObjectLimits.maxObjectsPerPage`. */
  maxEntities: 100_000,
  maxLayers: 1_000,
  maxBlockDepth: 16,
  /** Gruppencode-Paare der Datei. */
  maxPairs: 10_000_000,
  /** Größter Betrag einer Koordinate; größere, NaN und unendliche Werte verwerfen das Element. */
  maxCoordinate: 1e9,
  /** Ellipse, Spline, ungleich skalierter Kreis: größte Abweichung des Linienzugs relativ zur Größe. */
  curveTolerance: 0.001,
  maxCurvePoints: 1_000,
} as const;

export interface DxfLayer {
  readonly name: string;
  readonly color: Color;
  /** 1/100 mm oder `null` (Vorgabe). */
  readonly lineWidth: number | null;
  readonly lineType: LineType;
  /** Ausgeschaltet oder gefroren. */
  readonly hidden: boolean;
  readonly entityCount: number;
}

/** Eigenschaften; `null` = vom Layer. „Von Block“ löst io auf. */
export interface DxfEntityStyle {
  readonly layer: string;
  readonly color: Color | null;
  readonly lineWidth: number | null;
  readonly lineType: LineType | null;
}

/**
 * Geometrie in Zeichnungseinheiten, y nach oben, Winkel in Grad gegen den Uhrzeigersinn. Blöcke und Bemaßungen
 * sind aufgelöst; Linienzüge mit Bogenstücken sind in Linien und Bögen zerlegt.
 */
export type DxfEntity = DxfEntityStyle &
  (
    | {
        readonly kind: 'line';
        readonly x1: number;
        readonly y1: number;
        readonly x2: number;
        readonly y2: number;
      }
    | {
        readonly kind: 'polyline';
        /** Flach `[x0, y0, x1, y1, …]`, mindestens zwei Punkte. */
        readonly points: readonly number[];
        readonly closed: boolean;
        /** Vollflächige Schraffur bzw. SOLID. */
        readonly filled: boolean;
        /** Schraffur ohne eigene Kontur. */
        readonly outlined: boolean;
      }
    | {
        readonly kind: 'circle';
        readonly cx: number;
        readonly cy: number;
        readonly r: number;
        readonly filled: boolean;
        readonly outlined: boolean;
      }
    | {
        readonly kind: 'arc';
        readonly cx: number;
        readonly cy: number;
        readonly r: number;
        readonly startAngle: number;
        /** 0 < sweep < 360. */
        readonly sweep: number;
      }
    | {
        readonly kind: 'text';
        readonly x: number;
        readonly y: number;
        /** Klartext ohne Formatcodes, Zeilen mit `\n`. */
        readonly content: string;
        readonly height: number;
        readonly rotation: number;
        readonly hAlign: TextHAlign;
        readonly vAlign: TextVAlign;
      }
  );

export const DxfWarningCodes = [
  /** Element-Art nicht unterstützt; `params.type`, `params.count`. */
  'entitySkipped',
  /** Ellipse/Spline als Linienzug angenähert; `params.count`. */
  'curveApproximated',
  /** Element mit ungültiger oder zu großer Koordinate; `params.count`. */
  'invalidGeometry',
  /** Block fehlt oder ist zu tief verschachtelt; `params.name`. */
  'blockSkipped',
  /** Zeichensatz der Datei unbekannt, als Windows-1252 gelesen; `params.codePage`. */
  'unknownCodePage',
  /** Element mit Dicke, Höhe oder Lage außerhalb der xy-Ebene wurde auf die Ebene gelegt; `params.count`. */
  'flattened',
  /** Papierbereich nicht gelesen; `params.count`. */
  'paperSpaceSkipped',
] as const;
export type DxfWarningCode = (typeof DxfWarningCodes)[number];

export interface DxfWarning {
  readonly code: DxfWarningCode;
  readonly params: Readonly<Record<string, string | number>>;
}

export interface DxfDrawing {
  /** Versionskennung der Datei (`AC1009` …) oder '' (fehlt). */
  readonly version: string;
  /** Millimeter je Zeichnungseinheit laut `$INSUNITS`; `null` = nicht angegeben, der Anwender wählt. */
  readonly millimetersPerUnit: number | null;
  readonly layers: readonly DxfLayer[];
  readonly entities: readonly DxfEntity[];
  /** `null` = leer. */
  readonly bounds: {
    readonly minX: number;
    readonly minY: number;
    readonly maxX: number;
    readonly maxY: number;
  } | null;
  readonly warnings: readonly DxfWarning[];
}

/**
 * io `readDxf`: ASCII-DXF. Binäres DXF und DWG → `VALIDATION_FAILED` mit `params.reason` `dxfBinary`/`dxfDwg`;
 * sonst `dxfUnreadable`, `dxfTooLarge`, `dxfTooManyEntities`. Nie eine Exception. Kodierung: ab `AC1021` UTF-8,
 * davor `$DWGCODEPAGE`. Externe Referenzen und Bilder werden nie geladen.
 */
export type ReadDxf = (bytes: Uint8Array) => EcadResult<DxfDrawing>;

// ---------------------------------------------------------------------------
// Import ins Projekt (core)
// ---------------------------------------------------------------------------

export interface DxfImportOptions {
  readonly pageId: EntityId;
  /** Millimeter je Zeichnungseinheit (> 0). */
  readonly millimetersPerUnit: number;
  /** Maßstabsnenner: 1 = 1:1, 5 = 1:5 (> 0). */
  readonly scaleDenominator: number;
  /** Lage der linken oberen Ecke der Zeichnung auf dem Blatt. */
  readonly position: Point;
  /** Nur diese Layer der Datei (`null` = alle sichtbaren). */
  readonly layerNames: readonly string[] | null;
  /**
   * `single`: alles auf den angegebenen Layer, Farben und Breiten bleiben am Objekt.
   * `byName`: gleichnamigen eigenen Layer verwenden, sonst anlegen; mitgelieferte Layer nie.
   */
  readonly layerMode:
    { readonly type: 'single'; readonly layerId: EntityId } | { readonly type: 'byName' };
}

export const DxfImportProblems = [
  'pageMissing',
  'layerLocked',
  'layerMissing',
  'tooManyObjects',
  'tooManyLayers',
  'outOfRange',
  'invalidOptions',
  'nothingToImport',
] as const;
export type DxfImportProblem = (typeof DxfImportProblems)[number];

export interface DxfImportPlan {
  readonly objectCount: number;
  readonly bounds: Box | null;
  /** Zeichnung liegt vollständig auf dem Blatt. */
  readonly fitsSheet: boolean;
  readonly newLayerNames: readonly string[];
  /** Nach dem Runden auf 1/100 mm verschwundene Elemente. */
  readonly droppedCount: number;
  /** Sperrt den Befehl. */
  readonly problem: DxfImportProblem | null;
}

/** core `planDxfImport`: Vorschau, gleiche Rechnung wie der Befehl. */
export type PlanDxfImport = (
  state: DocumentState,
  drawing: DxfDrawing,
  options: DxfImportOptions,
) => DxfImportPlan;

/**
 * core `createDxfImportCommand`: ein Undo-Schritt. Geschlossene achsparallele Vierecke werden Rechtecke, Bögen
 * behalten Mittelpunkt, Radius und überstrichenen Bereich (Drehsinn normiert auf `sweepAngle > 0`).
 */
export type CreateDxfImportCommand = (drawing: DxfDrawing, options: DxfImportOptions) => Command;

/**
 * core `validateDxfDrawing`: Form und Grenzen. Der Renderer erhält die Zeichnung aus Main; geprüft wird sie im
 * Worker nach dem Lesen, damit ein Lesefehler nie ein ungültiges Modell liefert.
 */
export type ValidateDxfDrawing = (payload: unknown) => EcadResult<DxfDrawing>;
