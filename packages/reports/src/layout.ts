import {
  BuiltinIds,
  computeFrameLayout,
  defaultTitleBlockTemplate,
  PageFormats,
  ReportLayoutConstants,
  ReportTextRotations,
} from '@ecad/core';
import { isTextRow } from './table';
import type {
  DocumentState,
  EntityId,
  LayoutReportPages,
  PageFormatId,
  PageOrientation,
  ReportGraphic,
  ReportLayoutContext,
  ReportPageLayout,
  ReportSettings,
  TextHAlign,
  TextMetricsProvider,
  TitleBlockDefinition,
} from '@ecad/core';
import { reportText } from './catalog';
import { ReportGroupColumnKeys } from './capabilities';
import { splitLongRows } from './split';
import type { CoverSheetModel, Language, ReportGroup, ReportRow, ReportTable } from '@ecad/core';

/**
 * Ergänzende Maße des Seitenlayouts (eigene Festlegung reports, eingefroren über Golden-Tests).
 * - `contentInset`: Abstand der Tabelle zur inneren Rahmenlinie und zur Oberkante des Schriftfelds.
 * - `textReserve*`: Textstauchung mit Reserve. Der Zeichenbereich einer Zelle (Breite − 2 × Innenrand)
 *   wird nur zu `numerator/denominator` ausgenutzt, gemessen mit der Näherungsmetrik des Kontexts
 *   (core: 0,6 × Versalhöhe je Zeichen). Die echte Schrift (Noto Sans, Versalhöhe 0,72 em) läuft je
 *   nach Zeichen etwa 1,2- bis 1,45-mal breiter; mit 3/4 bleibt sie auch im PDF innerhalb der Zelle.
 *   Ist ein Text breiter als diese Reserve, bekommt er `maxWidth` = Reservebreite (render staucht per
 *   `scaleX`), sonst `maxWidth = null`. Nie umbrechen, nie abschneiden (ADR 0032).
 * - `headerFill`: Hinterlegung der Kopfzeile (hellgrau, druckt auch auf Schwarzweißdruckern lesbar).
 * - `sumLineGap`: Abstand der zweiten Linie der Doppellinie oberhalb einer Summenzeile.
 */
export const ReportPageConstants = {
  contentInset: 500,
  textReserveNumerator: 3,
  textReserveDenominator: 4,
  headerFill: '#e6e6e6',
  sumLineGap: 60,
} as const;

/** Zeichenbereich der Tabelle in Seitenkoordinaten (1/100 mm). */
export interface ReportContentArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  /** Unterkante (exklusiv): keine Zeile ragt darüber hinaus. */
  readonly bottom: number;
}

interface ResolvedTemplate {
  readonly id: EntityId;
  readonly definition: TitleBlockDefinition;
}

/**
 * Vorlage der Berichtsseiten: `settings.templateId`, sonst `ProjectSettings.defaultTemplateId`, sonst die
 * mitgelieferte Standardvorlage. Fehlt die gewünschte Vorlage im Zustand, gilt die Standardvorlage.
 */
export function resolveReportTemplate(
  state: Pick<DocumentState, 'settings' | 'titleBlockTemplates'>,
  settings: ReportSettings,
): ResolvedTemplate {
  const wanted =
    settings.templateId ?? state.settings.defaultTemplateId ?? BuiltinIds.defaultTitleBlockTemplate;
  const found =
    state.titleBlockTemplates.get(wanted) ??
    state.titleBlockTemplates.get(BuiltinIds.defaultTitleBlockTemplate);
  if (found !== undefined) return { id: found.id, definition: found.definition };
  return { id: defaultTitleBlockTemplate.id, definition: defaultTitleBlockTemplate.definition };
}

/**
 * Zeichenbereich: innerer Rahmen (core `computeFrameLayout`) oberhalb des Schriftfelds, um
 * `contentInset` eingerückt. Ist der Rahmen der Vorlage unbrauchbar, gilt der der Standardvorlage.
 */
export function computeReportContentArea(
  format: PageFormatId,
  orientation: PageOrientation,
  definition: TitleBlockDefinition,
): ReportContentArea {
  const fmt = PageFormats[format];
  const landscape = orientation === 'landscape';
  const sheetWidth = landscape ? fmt.height : fmt.width;
  const sheetHeight = landscape ? fmt.width : fmt.height;
  const frameOf = (def: TitleBlockDefinition): ReturnType<typeof computeFrameLayout> =>
    computeFrameLayout(sheetWidth, sheetHeight, def.frame, {
      width: def.titleBlock.width,
      height: def.titleBlock.height,
    });
  let used = definition;
  let frame: ReturnType<typeof computeFrameLayout>;
  try {
    frame = frameOf(definition);
  } catch {
    used = defaultTitleBlockTemplate.definition;
    frame = frameOf(used);
  }
  const inset = ReportPageConstants.contentInset;
  const { inner } = frame;
  const x = inner.x + inset;
  const y = inner.y + inset;
  const right = inner.x + inner.width - inset;
  const lower = used.titleBlock.height > 0 ? frame.titleBlockOrigin.y : inner.y + inner.height;
  const bottom = lower - inset;
  if (right <= x || bottom <= y) {
    throw new RangeError('layoutReportPages: Zeichenbereich der Berichtsseite ist leer');
  }
  return { x, y, width: right - x, bottom };
}

/**
 * Spaltengrenzen: Vorgabebreiten proportional auf `width` verteilt, Grenzen auf ganze 1/100 mm
 * gerundet, Summe exakt `width`. Ergebnis hat `widths.length + 1` Einträge.
 */
export function distributeColumns(widths: readonly number[], x: number, width: number): number[] {
  const total = widths.reduce((a, b) => a + b, 0);
  const bounds = [x];
  let cumulative = 0;
  widths.forEach((w, i) => {
    cumulative += total > 0 ? w : 1;
    const sum = total > 0 ? total : widths.length;
    bounds.push(
      i === widths.length - 1
        ? x + width
        : x + Math.floor((2 * cumulative * width + sum) / (2 * sum)),
    );
  });
  return bounds;
}

/** Höchstbreite für einen Text mit Reserve (siehe `ReportPageConstants`), `null` = passt. */
export function fitTextWidth(
  metrics: TextMetricsProvider,
  text: string,
  available: number,
  height: number,
): number | null {
  const budget = Math.max(
    0,
    Math.floor(
      (available * ReportPageConstants.textReserveNumerator) /
        ReportPageConstants.textReserveDenominator,
    ),
  );
  return metrics.measureLine(text, height, 'standard') > budget ? budget : null;
}

// ---------------------------------------------------------------------------
// Seitenaufteilung
// ---------------------------------------------------------------------------

type PlannedLine =
  | { readonly type: 'header' }
  | { readonly type: 'row'; readonly row: ReportRow }
  /** Über alle Spalten laufende Titelzeile (Gruppe innerhalb der durchlaufenden Verbindungsliste). */
  | { readonly type: 'title'; readonly text: string };

interface PlannedPage {
  readonly title: string;
  /** Gruppenkopf über der Tabelle (Klemmen-/Kabelplan) oder `null`. */
  readonly heading: string | null;
  readonly functionNodeId: EntityId | null;
  readonly locationNodeId: EntityId | null;
  readonly lines: PlannedLine[];
}

const L = ReportLayoutConstants;

function lineHeight(line: PlannedLine): number {
  switch (line.type) {
    case 'header':
      return L.headerRowHeight;
    case 'row':
      return L.rowHeight;
    case 'title':
      return L.groupTitleHeight;
  }
}

function planPages(table: ReportTable, area: ReportContentArea, perGroup: boolean): PlannedPage[] {
  const { language } = table;
  const continued = (title: string): string => reportText(language, 'page.continued', { title });
  const pages: PlannedPage[] = [];
  // Schreibmarke der aktuellen Seite (Objekt, damit die Hilfsfunktionen sie fortschreiben).
  const cursor = { y: 0, hasRow: false };

  const open = (
    title: string,
    heading: string | null,
    structure: ReportGroup | null = null,
  ): PlannedPage => {
    const p: PlannedPage = {
      title,
      heading,
      functionNodeId: structure?.functionNodeId ?? null,
      locationNodeId: structure?.locationNodeId ?? null,
      lines: [{ type: 'header' }],
    };
    pages.push(p);
    cursor.y = area.y + (heading === null ? 0 : L.groupTitleHeight) + L.headerRowHeight;
    cursor.hasRow = false;
    return p;
  };
  // Eine Zeile passt, wenn sie über der Unterkante endet; auf einer Seite ohne Datenzeile wird
  // mindestens eine gesetzt (Fortschritt auch bei winzigem Zeichenbereich).
  const place = (current: PlannedPage, line: PlannedLine): boolean => {
    const h = lineHeight(line);
    if (cursor.hasRow && cursor.y + h > area.bottom) return false;
    current.lines.push(line);
    cursor.y += h;
    if (line.type === 'row') cursor.hasRow = true;
    return true;
  };

  // Verbindungsliste: eine durchlaufende Folge von Seiten, beginnend mit der ersten.
  let running: PlannedPage | null = perGroup ? null : open(table.title, null);
  for (const group of table.groups) {
    if (perGroup || running === null) {
      const pageTitle = group.key === '' ? table.title : `${table.title} ${group.key}`;
      const heading = group.title === '' ? null : group.title;
      let current = open(pageTitle, heading, group);
      for (const row of group.rows) {
        const line: PlannedLine = { type: 'row', row };
        if (!place(current, line)) {
          current = open(pageTitle, heading === null ? null : continued(heading), group);
          place(current, line);
        }
      }
    } else {
      let current: PlannedPage = running;
      const titleLine: PlannedLine | null =
        group.title === '' ? null : { type: 'title', text: group.title };
      if (
        titleLine !== null &&
        cursor.hasRow &&
        cursor.y + L.groupTitleHeight + L.rowHeight > area.bottom
      ) {
        current = open(table.title, null);
      }
      if (titleLine !== null) place(current, titleLine);
      for (const row of group.rows) {
        const line: PlannedLine = { type: 'row', row };
        if (!place(current, line)) {
          current = open(table.title, null);
          if (titleLine !== null) place(current, { type: 'title', text: continued(group.title) });
          place(current, line);
        }
      }
      running = current;
    }
  }
  return pages;
}

// ---------------------------------------------------------------------------
// Grafik
// ---------------------------------------------------------------------------

function textGraphic(
  x: number,
  y: number,
  text: string,
  height: number,
  hAlign: TextHAlign,
  maxWidth: number | null,
): ReportGraphic {
  return {
    kind: 'text',
    x,
    y,
    text,
    height,
    hAlign,
    vAlign: 'middle',
    rotation: ReportTextRotations.horizontal,
    maxWidth,
  };
}

function cellAnchor(align: TextHAlign, left: number, right: number): number {
  const pad = L.cellPadding;
  switch (align) {
    case 'left':
      return left + pad;
    case 'center':
      return Math.floor((left + right) / 2);
    case 'right':
      return right - pad;
  }
}

interface PageGeometry {
  readonly area: ReportContentArea;
  readonly bounds: readonly number[];
  /** Indizes der in der Seitenansicht sichtbaren Spalten (ohne Gruppenspalte). */
  readonly visible: readonly number[];
  readonly metrics: TextMetricsProvider;
  readonly language: ReportTable['language'];
}

function warningText(row: ReportRow, g: PageGeometry): string {
  const text = g.visible
    .map((i) => row.cells[i] ?? '')
    .filter((c) => c !== '')
    .join(' ');
  const prefix = row.kind === 'note' ? 'page.notePrefix' : 'page.warningPrefix';
  return reportText(g.language, prefix, { text });
}

function drawPage(page: PlannedPage, table: ReportTable, g: PageGeometry): ReportGraphic[] {
  const { area, bounds, visible, metrics } = g;
  const right = area.x + area.width;
  const pad = L.cellPadding;
  const fullText = area.width - 2 * pad;
  const graphics: ReportGraphic[] = [];
  const texts: ReportGraphic[] = [];
  let y = area.y;

  if (page.heading !== null) {
    texts.push(
      textGraphic(
        area.x + pad,
        y + Math.floor(L.groupTitleHeight / 2),
        page.heading,
        L.groupTitleTextHeight,
        'left',
        fitTextWidth(metrics, page.heading, fullText, L.groupTitleTextHeight),
      ),
    );
    y += L.groupTitleHeight;
  }

  const blockTop = y;
  const tops: number[] = [];
  for (const line of page.lines) {
    tops.push(y);
    y += lineHeight(line);
  }
  const blockBottom = y;

  // Kopfzeile hinterlegt
  graphics.push({
    kind: 'rect',
    x: area.x,
    y: blockTop,
    width: area.width,
    height: L.headerRowHeight,
    strokeWidth: null,
    fill: ReportPageConstants.headerFill,
  });
  // Waagerechte Linien zwischen den Zeilen
  for (let i = 1; i < tops.length; i++) {
    const ty = tops[i] ?? 0;
    graphics.push({ kind: 'line', x1: area.x, y1: ty, x2: right, y2: ty, width: L.lineWidth });
    const line = page.lines[i];
    if (line?.type === 'row' && line.row.kind === 'sum') {
      // Summenzeile: Doppellinie oberhalb
      const gy = ty + ReportPageConstants.sumLineGap;
      graphics.push({ kind: 'line', x1: area.x, y1: gy, x2: right, y2: gy, width: L.lineWidth });
    }
  }
  // Senkrechte Linien je Lauf aufeinanderfolgender Zellenzeilen (Warn- und Titelzeilen sind verbunden)
  const spans = page.lines.map(
    (line) => line.type === 'title' || (line.type === 'row' && isTextRow(line.row)),
  );
  for (let c = 1; c < bounds.length - 1; c++) {
    const bx = bounds[c] ?? 0;
    let runStart = -1;
    for (let i = 0; i <= page.lines.length; i++) {
      const isCell = i < page.lines.length && spans[i] === false;
      if (isCell && runStart < 0) runStart = i;
      if (!isCell && runStart >= 0) {
        const y1 = tops[runStart] ?? blockTop;
        const y2 = i < tops.length ? (tops[i] ?? blockBottom) : blockBottom;
        graphics.push({ kind: 'line', x1: bx, y1, x2: bx, y2, width: L.lineWidth });
        runStart = -1;
      }
    }
  }
  // Außenrahmen der Tabelle
  graphics.push({
    kind: 'rect',
    x: area.x,
    y: blockTop,
    width: area.width,
    height: blockBottom - blockTop,
    strokeWidth: L.frameLineWidth,
    fill: null,
  });

  // Texte
  page.lines.forEach((line, i) => {
    const top = tops[i] ?? 0;
    const h = lineHeight(line);
    const cy = top + Math.floor(h / 2);
    if (line.type === 'title') {
      texts.push(
        textGraphic(
          area.x + pad,
          cy,
          line.text,
          L.groupTitleTextHeight,
          'left',
          fitTextWidth(metrics, line.text, fullText, L.groupTitleTextHeight),
        ),
      );
      return;
    }
    if (line.type === 'row' && isTextRow(line.row)) {
      const text = warningText(line.row, g);
      texts.push(
        textGraphic(
          area.x + pad,
          cy,
          text,
          L.textHeight,
          'left',
          fitTextWidth(metrics, text, fullText, L.textHeight),
        ),
      );
      return;
    }
    const textHeight = line.type === 'header' ? L.headerTextHeight : L.textHeight;
    visible.forEach((col, v) => {
      const column = table.columns[col];
      if (column === undefined) return;
      const text = line.type === 'header' ? column.header : (line.row.cells[col] ?? '');
      if (text === '') return;
      const left = bounds[v] ?? area.x;
      const cellRight = bounds[v + 1] ?? right;
      texts.push(
        textGraphic(
          cellAnchor(column.align, left, cellRight),
          cy,
          text,
          textHeight,
          column.align,
          fitTextWidth(metrics, text, cellRight - left - 2 * pad, textHeight),
        ),
      );
    });
  });

  return [...graphics, ...texts];
}

function emptyPageGraphics(table: ReportTable, g: PageGeometry): ReportGraphic[] {
  const text = reportText(table.language, 'page.empty');
  const pad = L.cellPadding;
  return [
    textGraphic(
      g.area.x + Math.floor(g.area.width / 2),
      g.area.y + Math.floor((g.area.bottom - g.area.y) / 2),
      text,
      L.groupTitleTextHeight,
      'center',
      fitTextWidth(g.metrics, text, g.area.width - 2 * pad, L.groupTitleTextHeight),
    ),
  ];
}

/**
 * Tabelle auf Berichtsseiten verteilen (`LayoutReportPages`, ADR 0032):
 * - Format/Ausrichtung aus `ReportSettings` (Standard A3 quer), Rahmen/Schriftfeld aus der Vorlage;
 *   Zeichenbereich = innerer Rahmen oberhalb des Schriftfelds (`computeReportContentArea`).
 * - Spaltenbreiten proportional auf die Breite des Zeichenbereichs; die Gruppenspalte (Leiste/Kabel)
 *   steht im Gruppenkopf über der Tabelle.
 * - Kopfzeile auf jeder Seite; Klemmen-/Kabelplan: jede Gruppe beginnt auf einer neuen Seite, Folgeseiten
 *   tragen den Gruppenkopf mit „(Fortsetzung)“; Verbindungsliste läuft durch.
 * - Warnzeilen laufen über alle Spalten und beginnen mit „Warnung:“.
 * - Texte mit Reserve gestaucht (`fitTextWidth`), nie umgebrochen oder abgeschnitten.
 * - Leerer Bericht (keine Zeile) → eine Seite mit Hinweistext.
 * Seitentitel `Klemmenplan =A1+S1-X1` (Gruppe) bzw. Berichtstitel, Kennung `<Kürzel>/<Index>`.
 */
export interface LayoutTableOptions {
  /** Jede Gruppe auf neuer Seite mit Gruppenkopf (Klemmen-/Kabelplan); sonst durchlaufend mit Titelzeilen. */
  readonly newPagePerGroup: boolean;
}

/**
 * Layout einer Tabelle der Vorlagenstufe (`applyReportTemplate`), auch mit Summenzeilen und den Arten
 * der Phase b. Gleiche Regeln wie `layoutReportPages`; die Gruppenspalte (`ReportGroupColumnKeys`) steht
 * im Gruppenkopf und wird nicht als Spalte gezeichnet, wo immer sie in der Tabelle steht. Summenzeilen
 * tragen eine Doppellinie oberhalb. `newPagePerGroup` fehlt: Klemmen-/Kabelplan je Gruppe eine Seite.
 * Das Ergebnis trägt `reportKind` der Tabelle (nach der Contract-Integration identisch zu `ReportKind`).
 */
export function layoutTemplateTable(
  source: ReportTable,
  ctx: ReportLayoutContext,
  options: Partial<LayoutTableOptions> = {},
): readonly ReportPageLayout[] {
  const { settings } = ctx;
  // Überlange Zellen lehnt der PDF-Export ab (ADR 0053).
  const table = splitLongRows(source);
  const groupKey = ReportGroupColumnKeys[table.kind];
  const perGroup =
    options.newPagePerGroup ??
    (table.kind === 'terminalPlan' ||
      table.kind === 'cablePlan' ||
      table.kind === 'plcAssignmentList' ||
      table.kind === 'cabinetWiringList' ||
      table.kind === 'cabinetLabelList' ||
      table.kind === 'cabinetDuctList');
  const template = resolveReportTemplate(ctx.state, settings);
  const area = computeReportContentArea(
    settings.pageFormat,
    settings.orientation,
    template.definition,
  );
  const visible = table.columns.map((c, i) => (c.key === groupKey ? -1 : i)).filter((i) => i >= 0);
  const bounds = distributeColumns(
    visible.map((i) => table.columns[i]?.width ?? 0),
    area.x,
    area.width,
  );
  const geometry: PageGeometry = {
    area,
    bounds,
    visible,
    metrics: ctx.metrics,
    language: table.language,
  };

  const rowCount = table.groups.reduce((n, grp: ReportGroup) => n + grp.rows.length, 0);
  const contents: {
    readonly title: string;
    readonly functionNodeId: EntityId | null;
    readonly locationNodeId: EntityId | null;
    readonly graphics: readonly ReportGraphic[];
  }[] =
    rowCount === 0
      ? [
          {
            title: table.title,
            functionNodeId: null,
            locationNodeId: null,
            graphics: emptyPageGraphics(table, geometry),
          },
        ]
      : planPages(table, area, perGroup).map((p) => ({
          title: p.title,
          functionNodeId: p.functionNodeId,
          locationNodeId: p.locationNodeId,
          graphics: drawPage(p, table, geometry),
        }));

  const abbreviation = reportText(table.language, `abbreviations.${table.kind}`);
  const count = contents.length;
  return contents.map((c, i): ReportPageLayout => ({
    reportKind: table.kind,
    index: i + 1,
    count,
    format: settings.pageFormat,
    orientation: settings.orientation,
    templateId: template.id,
    title: c.title,
    designation: `${abbreviation}/${i + 1}`,
    functionNodeId: c.functionNodeId,
    locationNodeId: c.locationNodeId,
    graphics: c.graphics,
  }));
}

/** `LayoutReportPages` für die M5-Arten (Standard: Klemmen-/Kabelplan je Gruppe eine Seite). */
export const layoutReportPages: LayoutReportPages = (table, ctx) => layoutTemplateTable(table, ctx);

/** Maße des Deckblatts (Versalhöhen und Zeilenabstand in 1/100 mm). */
export const CoverSheetConstants = {
  titleHeight: 900,
  normalHeight: 450,
  titleGap: 1_800,
  normalGap: 1_100,
  labelGap: 300,
} as const;

/**
 * Deckblatt auf eine Seite setzen (`CoverSheetModel`, keine Tabelle): Felder untereinander ab
 * `topPermille` der Zeichenbereichshöhe, Felder ohne Beschriftung mittig, mit Beschriftung Beschriftung
 * rechtsbündig links und Wert linksbündig rechts der Mitte. Ohne Felder erscheint der Hinweistext.
 * Kennung `<prefix>/1`, Titel `title`.
 */
export function layoutCoverSheet(
  model: CoverSheetModel,
  ctx: ReportLayoutContext,
  options: {
    readonly language: Language;
    readonly topPermille: number;
    readonly title: string;
    readonly designationPrefix: string;
  },
): readonly ReportPageLayout[] {
  const { settings } = ctx;
  const template = resolveReportTemplate(ctx.state, settings);
  const area = computeReportContentArea(
    settings.pageFormat,
    settings.orientation,
    template.definition,
  );
  const C = CoverSheetConstants;
  const graphics: ReportGraphic[] = [];
  const centerX = area.x + Math.floor(area.width / 2);
  const half = Math.floor(area.width / 2) - L.cellPadding;
  const permille = Math.min(1000, Math.max(0, Math.trunc(options.topPermille)));
  let y = area.y + Math.floor(((area.bottom - area.y) * permille) / 1000);
  const text = (
    x: number,
    cy: number,
    value: string,
    height: number,
    hAlign: TextHAlign,
    available: number,
  ): ReportGraphic =>
    textGraphic(x, cy, value, height, hAlign, fitTextWidth(ctx.metrics, value, available, height));
  if (model.fields.length === 0) {
    graphics.push(
      text(
        centerX,
        Math.floor((area.y + area.bottom) / 2),
        reportText(options.language, 'page.empty'),
        L.groupTitleTextHeight,
        'center',
        area.width - 2 * L.cellPadding,
      ),
    );
  }
  for (const f of model.fields) {
    const height = f.emphasis === 'title' ? C.titleHeight : C.normalHeight;
    const step = f.emphasis === 'title' ? C.titleGap : C.normalGap;
    const cy = y + Math.floor(step / 2);
    if (f.label === '') {
      graphics.push(text(centerX, cy, f.value, height, 'center', area.width - 2 * L.cellPadding));
    } else {
      graphics.push(text(centerX - C.labelGap, cy, f.label, height, 'right', half - C.labelGap));
      graphics.push(text(centerX + C.labelGap, cy, f.value, height, 'left', half - C.labelGap));
    }
    y += step;
  }
  return [
    {
      reportKind: 'coverSheet',
      index: 1,
      count: 1,
      format: settings.pageFormat,
      orientation: settings.orientation,
      templateId: template.id,
      title: options.title,
      designation: `${options.designationPrefix}/1`,
      functionNodeId: null,
      locationNodeId: null,
      graphics,
    },
  ];
}
