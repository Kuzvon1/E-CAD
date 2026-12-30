import type { ProjectPageNumbering } from './reportTemplates';
import type { CrossReferenceModel } from './crossReference';
import type { ImageDrawCommand } from './images';
import type { DocumentState } from './commands';
import type { Color, EntityId, FontKey, Layer, LineType, TextHAlign, TextVAlign } from './document';
import type { Box, Vec2 } from './geometry';
import type { PageLink } from './pdfLinks';
import type { Language, ProjectInfo } from './project';

/**
 * Renderer-Schnittstelle (docs/adr/0007-renderer-canvas2d-zeichenbefehle.md).
 *
 * Pipeline: DocumentState → `buildPageDisplayList` (rein, DOM-frei, packages/render/src/scene)
 * → `PageDisplayList` (Zeichenbefehle in Seitenkoordinaten) → Backend:
 *   - Canvas2D (Bildschirm, packages/render/src/canvas)
 *   - SVG (Golden-Tests/Diagnose, packages/render/src/svg, DOM-frei)
 *   - PDF (M9, packages/io – nutzt dieselbe Display-Liste)
 * Bildschirm und Druck sehen dadurch gleich aus; Golden-Tests vergleichen die Display-Liste als JSON.
 *
 * Determinismus: Alle Koordinaten in Zeichenbefehlen sind in 1/100 mm und auf ganze Zahlen gerundet
 * (`Math.round`), Winkel in Grad × 1000 gerundet. Stile sind aufgelöst (kein „ByLayer“ mehr).
 * Detailstufen (LOD, z. B. Text unter 3 px als Balken) entscheidet NUR das Bildschirm-Backend,
 * nie die Display-Liste.
 */

/** Aufgelöster Strich (ohne ByLayer). */
export interface ResolvedStroke {
  readonly color: Color;
  /** 1/100 mm. Bildschirm zeichnet mindestens 1 Gerätepixel. */
  readonly width: number;
  readonly lineType: LineType;
}

export type DrawCommand =
  | ImageDrawCommand
  | {
      readonly op: 'line';
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly stroke: ResolvedStroke;
    }
  | {
      readonly op: 'polyline';
      /** Flaches Koordinatenarray [x0, y0, x1, y1, …]. */
      readonly points: readonly number[];
      readonly closed: boolean;
      readonly stroke: ResolvedStroke | null;
      readonly fill: Color | null;
    }
  | {
      readonly op: 'rect';
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly stroke: ResolvedStroke | null;
      readonly fill: Color | null;
    }
  | {
      readonly op: 'circle';
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly stroke: ResolvedStroke | null;
      readonly fill: Color | null;
    }
  | {
      readonly op: 'arc';
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      /** 1/1000 Grad, Konvention wie geometry.ts. */
      readonly startAngle: number;
      readonly sweepAngle: number;
      readonly stroke: ResolvedStroke;
    }
  | {
      /**
       * Eine Textzeile. (x, y) ist der Ankerpunkt AUF DER GRUNDLINIE nach Drehung um den Einfügepunkt;
       * mehrzeilige Texte werden im Szenenaufbau in je einen Befehl je Zeile zerlegt. `hAlign` bezieht
       * sich auf diesen Anker; `vAlign` ist in der Display-Liste immer 'baseline' (die vertikale
       * Ausrichtung ist bereits in (x, y) eingerechnet, Textlayout aus core `layoutText`).
       */
      readonly op: 'text';
      readonly x: number;
      readonly y: number;
      readonly text: string;
      readonly height: number;
      readonly rotation: number;
      readonly hAlign: TextHAlign;
      readonly vAlign: TextVAlign;
      readonly font: FontKey;
      readonly color: Color;
      /** Horizontale Stauchung 0 < scaleX ≤ 1 (Schriftfeld `maxWidth`). */
      readonly scaleX: number;
    };

export type DrawOp = DrawCommand['op'];

/** Herkunft eines Display-Items: Seitenobjekt, Rahmen/Schriftfeld oder Blatt (Hintergrund). */
export type DisplayItemSource =
  | { readonly type: 'object'; readonly objectId: EntityId }
  | { readonly type: 'frame' }
  | { readonly type: 'sheet' }
  /** M5 (ADR 0032): Inhalt einer Berichtsseite (Tabelle), `layerId = null`. */
  | { readonly type: 'report' };

/**
 * M5 (Review M4 N1): fachliche Rolle eines Items, unabhängig von Objektidentität (übersteht Kopie,
 * JSON-Roundtrip, Worker). `crossReference`: Querverweis-Item eines Quellobjekts (`source.objectId` =
 * Quellobjekt, Layer `crossReferences`). Fehlt = normales Item. render setzt das Feld ab M5 (T8) und
 * entfernt die WeakSet-Markierung.
 */
export const DisplayItemRoles = ['crossReference'] as const;
export type DisplayItemRole = (typeof DisplayItemRoles)[number];

/**
 * Schriftmaße der logischen Schrift `standard` (Noto Sans), gemeinsam für Canvas, SVG und PDF (io):
 * Schriftgröße = Versalhöhe / `capHeightRatio`. render/scene/constants.ts verwendet ab M5 diesen Wert (T8).
 */
export const StandardFontMetrics = {
  capHeightRatio: 0.72,
} as const;

/** Zeichenbefehle eines Objekts. Reihenfolge der Items = Zeichenreihenfolge. */
export interface DisplayItem {
  readonly source: DisplayItemSource;
  readonly layerId: EntityId | null;
  /** Hüllkörper in Seitenkoordinaten (für Culling), aus `PageQueries.getBounds`. */
  readonly bounds: Box;
  readonly commands: readonly DrawCommand[];
  /** M5 (optional): siehe `DisplayItemRoles`. */
  readonly role?: DisplayItemRole | undefined;
}

export interface PageDisplayList {
  readonly pageId: EntityId;
  /** Blattgröße in 1/100 mm (nach Ausrichtung). */
  readonly sheetWidth: number;
  readonly sheetHeight: number;
  readonly items: readonly DisplayItem[];
  /** M15 (optional, ADR 0093): Sprünge dieser Seite, nur mit `SceneContext.links`. Nur das PDF wertet sie aus. */
  readonly links?: readonly PageLink[] | undefined;
}

/** Eingaben für den Szenenaufbau (alles, was Schriftfeldfelder auflösen muss). */
export interface SceneContext {
  readonly state: DocumentState;
  readonly projectInfo: ProjectInfo;
  /** Übersetzer für `TemplateGraphic.labelKey` (Sprache der Ausgabe). */
  readonly translate: (key: string) => string;
  /** Zahlformat für Maßwerte (de: Dezimalkomma, en: Dezimalpunkt). */
  readonly language: Language;
  /** Layer-Sichtbarkeit ignorieren und nur `printable` beachten (Export) oder `visible` (Bildschirm). */
  readonly purpose: 'screen' | 'print';
  /**
   * M3 (optional): Leitungen in Aderfarbe (`WireColorDisplayValues`) statt Layerfarbe zeichnen.
   * Standard `false`. Ansichtszustand, nicht im Dokument; Druck/Export nutzt den Wert des Aufrufers.
   */
  readonly wireColors?: boolean | undefined;
  /**
   * M4 (optional, ADR 0026): Querverweismodell (z. B. aus der `CrossReferenceEngine` im DocumentAdapter).
   * Fehlt es, berechnet render es selbst mit core `computeCrossReferences(state)` (gleiches Ergebnis,
   * Golden-Tests ohne Engine). Gezeichnet wird auf dem mitgelieferten Layer `crossReferences`.
   */
  readonly crossReferences?: CrossReferenceModel | undefined;
  /**
   * M6 (optional, ADR 0036): Blatt x von y im Projekt einschließlich Berichtsseiten (`ProjectPageOrder`)
   * für `page.index`/`page.count`. Fehlt es, gilt wie bisher die Seitenbaum-Reihenfolge ohne Berichte.
   */
  readonly pageNumbering?: ProjectPageNumbering | undefined;
  /**
   * M10 (optional): Sprache von Datum und Status der Revisionen im Schriftfeld (Ausgabe in gewählter Sprache).
   * Fehlt sie, gilt wie bisher die Quellsprache des Projekts.
   */
  readonly textLanguage?: Language | undefined;
  /** M15 (optional): `PageDisplayList.links` füllen. Standard `false`, damit vorhandene Ausgaben gleich bleiben. */
  readonly links?: boolean | undefined;
}

/** Rein, DOM-frei (packages/render). Gleiche Eingabe → bytegleiches JSON. */
export type BuildPageDisplayList = (pageId: EntityId, context: SceneContext) => PageDisplayList;

/**
 * Ausgabe-Backend. Bekommt Befehle in Seitenkoordinaten; die Transformation (Kamera) setzt das
 * Backend vorher selbst. Wird von Canvas2D, SVG und (M9) PDF implementiert.
 */
export interface DrawBackend {
  begin(sheetWidth: number, sheetHeight: number): void;
  draw(command: DrawCommand): void;
  end(): void;
}

// ---------------------------------------------------------------------------
// Kamera und Ansicht
// ---------------------------------------------------------------------------

/**
 * Kamera: welcher Seitenpunkt in der Mitte des Viewports liegt und wie groß.
 * `scale` = Bildschirmpixel (CSS-Pixel) je 1/100 mm. 1:1 am Bildschirm ≈ 0,0378 (96 dpi).
 */
export interface Camera {
  readonly center: Vec2;
  readonly scale: number;
}

export const CameraLimits = {
  /** A0 passt noch mehrfach in kleine Fenster. */
  minScale: 0.0005,
  /** ca. 1 px je 1/100 mm → 0,01-mm-Details sichtbar. */
  maxScale: 1,
  /** Faktor je Mausradstufe. */
  wheelZoomFactor: 1.2,
} as const;

/** Viewport in CSS-Pixeln plus Gerätepixelverhältnis (HiDPI). */
export interface Viewport {
  readonly width: number;
  readonly height: number;
  readonly devicePixelRatio: number;
}

/** Ansichtszustand (nicht im Dokument, nicht undo-fähig). */
export interface ViewOptions {
  readonly gridVisible: boolean;
  readonly snapEnabled: boolean;
  /** Fangradius in Bildschirmpixeln. */
  readonly snapRadiusPx: number;
}

/** Overlay-Inhalte über der Szene (nicht Teil der Display-Liste, nicht gedruckt). */
export interface OverlayState {
  readonly selectedIds: ReadonlySet<EntityId>;
  readonly hoverId: EntityId | null;
  /** Gummiband/Vorschau eines Werkzeugs, in Seitenkoordinaten. */
  readonly preview: readonly DrawCommand[];
  readonly selectionBox: { readonly box: Box; readonly mode: 'inside' | 'intersect' } | null;
  readonly snapMarker: { readonly point: Vec2; readonly kind: string } | null;
  /**
   * M2 (optional): Anschlusspunkte hervorheben (z. B. bei Hover/Auswahl von Symbolen, beim Platzieren).
   * Nur Bildschirm, nie gedruckt.
   */
  readonly connectionMarkers?: readonly Vec2[] | undefined;
  /**
   * M3 (optional): hervorgehobenes Netz (Leitungen, Knoten, Verbinder, Symbole mit Anschluss im Netz) und
   * die Anschlusspunkte des Netzes. Wird über der Szene in Hervorhebungsfarbe nachgezeichnet.
   */
  readonly netHighlight?:
    { readonly objectIds: ReadonlySet<EntityId>; readonly points: readonly Vec2[] } | undefined;
  /** M3 (optional): offene Anschlüsse/Leitungsenden markieren (z. B. kleines Kreuz), nur Bildschirm. */
  readonly openEndMarkers?: readonly Vec2[] | undefined;
  /** M3 (optional): Markierung der aktuell gewählten Meldung der Regelprüfung. */
  readonly ruleMarker?:
    { readonly point: Vec2; readonly severity: 'error' | 'warning' | 'info' } | undefined;
  /**
   * M4 (optional): Klickbereich eines Querverweisziels unter dem Mauszeiger hervorheben (Hinweis
   * „Doppelklick springt“), nur Bildschirm.
   */
  readonly crossReferenceHover?: Box | undefined;
  /** M4 (optional): Zielobjekt nach einem Sprung kurz markieren (Hüllkörper), nur Bildschirm. */
  readonly jumpMarker?: Box | undefined;
}

/**
 * M2: Vorschau eines Symbols ohne Seite (Bibliotheksbrowser, Symbol-Editor). Rein, DOM-frei
 * (packages/render `buildSymbolPreview`). Koordinaten lokal (Ursprung = Einfügepunkt), ganzzahlig.
 */
export interface SymbolPreviewList {
  readonly bounds: Box;
  readonly commands: readonly DrawCommand[];
  /** Anschlusspunkte (lokal) für Markierungen. */
  readonly connections: readonly Vec2[];
}

export interface RenderStats {
  /** Dauer des letzten Frames in ms (Zeichnen inkl. Culling). */
  readonly lastFrameMs: number;
  /** Gleitender Mittelwert der letzten 60 Frames in ms. */
  readonly averageFrameMs: number;
  readonly drawnItems: number;
  readonly culledItems: number;
}

/**
 * Bildschirm-Renderer einer Seite (packages/render/src/canvas). Zeichnet in requestAnimationFrame,
 * höchstens ein Frame je Animationsframe, nur wenn sich etwas geändert hat.
 */
export interface PageRenderer {
  setDisplayList(list: PageDisplayList): void;
  /** Ersetzt nur die Items der genannten Objekte (inkrementell nach Änderungen). */
  updateItems(changed: readonly DisplayItem[], removedObjectIds: readonly EntityId[]): void;
  /**
   * Interaktions-LOD (Zoom/Pan/Ziehen): bei großen Seiten zeichnet das Backend vereinfacht
   * (Texte als Balken, Strichlinien durchgezogen, halbe Pixeldichte). Entscheidet nur das
   * Bildschirm-Backend; die Display-Liste bleibt unverändert. `false` stellt das volle Bild her.
   */
  setInteracting?(on: boolean): void;
  /**
   * Layer-Stile und -Sichtbarkeit. Der Renderer blendet Items unsichtbarer Layer aus. Items von Layern,
   * die beim Aufbau der Display-Liste (purpose `screen`) bereits unsichtbar waren, fehlen in der Liste:
   * Beim WIEDER-Einblenden muss der Aufrufer die Display-Liste neu aufbauen (`setDisplayList`).
   */
  setLayers(layers: readonly Layer[]): void;
  setCamera(camera: Camera): void;
  getCamera(): Camera;
  setViewport(viewport: Viewport): void;
  setViewOptions(options: ViewOptions, gridSize: number): void;
  setOverlay(overlay: OverlayState): void;
  /** Bildschirm (CSS-Pixel) → Seite (1/100 mm, Gleitkomma). */
  screenToPage(point: Vec2): Vec2;
  pageToScreen(point: Vec2): Vec2;
  /** Sichtbarer Seitenbereich. */
  visibleBox(): Box;
  /** Kamera so setzen, dass das Blatt vollständig sichtbar ist. */
  zoomToFit(): void;
  requestRender(): void;
  getStats(): RenderStats;
  dispose(): void;
}
