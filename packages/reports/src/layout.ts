import {
  BuiltinIds,
  computeFrameLayout,
  PdfLinkLimits,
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
  ReportPageLink,
  ReportSettings,
  TextHAlign,
  TextMetricsProvider,
  TitleBlockDefinition,
} from '@ecad/core';
import { reportText } from './catalog';
import { fitColumns, isValueText } from './columnFit';
import { ReportGroupColumnKeys } from './capabilities';
import { continuationMarker, splitLongRows } from './split';
import { drain, type Steps } from './steps';
import { wrapText } from './wrap';
import type { CoverSheetModel, Language, ReportGroup, ReportRow, ReportTable } from '@ecad/core';

/**
 * Ergänzende Maße des Seitenlayouts (eigene Festlegung reports, eingefroren über Golden-Tests).
 * - `contentInset`: Abstand der Tabelle zur inneren Rahmenlinie und zur Oberkante des Schriftfelds.
 * - `textReserve*`: Textstauchung mit Reserve. Der Zeichenbereich einer Zelle (Breite − 2 × Innenrand)
 *   wird nur zu `numerator/denominator` ausgenutzt, gemessen mit der Näherungsmetrik des Kontexts
 *   (core: 0,6 × Versalhöhe je Zeichen). Die echte Schrift (Noto Sans, Versalhöhe 0,72 em) läuft je
 *   nach Zeichen etwa 1,2- bis 1,45-mal breiter; mit 3/4 bleibt sie auch im PDF innerhalb der Zelle.
 *   Ist ein Text breiter als diese Reserve, bekommt er `maxWidth` = Reservebreite (render staucht per
 *   `scaleX`), sonst `maxWidth = null`. Nie abschneiden (ADR 0032); unter dem Stauchfaktor 3/4 wird in
 *   Tabellen umgebrochen (ADR 0077, `wrapText`).
 * - `wrapStep*`: Zeilenabstand umbrochener Texte als Vielfaches der Versalhöhe.
 * - `headerFill`: Hinterlegung der Kopfzeile (hellgrau, druckt auch auf Schwarzweißdruckern lesbar).
 * - `sumLineGap`: Abstand der zweiten Linie der Doppellinie oberhalb einer Summenzeile.
 */
export const ReportPageConstants = {
  contentInset: 500,
  textReserveNumerator: 3,
  textReserveDenominator: 4,
  headerFill: '#e6e6e6',
  sumLineGap: 60,
  wrapStepNumerator: 8,
  wrapStepDenominator: 5,
  footerOffset: 250,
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

/** Nutzbare Breite mit Reserve (`textReserve*`). */
function reserveWidth(available: number): number {
  return Math.max(
    0,
    Math.floor(
      (available * ReportPageConstants.textReserveNumerator) /
        ReportPageConstants.textReserveDenominator,
    ),
  );
}

/** Höchstbreite für einen Text mit Reserve (siehe `ReportPageConstants`), `null` = passt. */
export function fitTextWidth(
  metrics: TextMetricsProvider,
  text: string,
  available: number,
  height: number,
): number | null {
  const budget = reserveWidth(available);
  return metrics.measureLine(text, height, 'standard') > budget ? budget : null;
}

// ---------------------------------------------------------------------------
// Seitenaufteilung
// ---------------------------------------------------------------------------

type PlannedLine =
  /** Spaltenköpfe, je sichtbarer Spalte in Zeilen umbrochen. */
  | { readonly type: 'header'; readonly cells: Cells; readonly height: number }
  /**
   * Datenzeile (bei Warnzeilen eine einzige Zelle über alle Spalten). `continued`: Fortsetzung einer Zeile,
   * die nicht auf die Seite gepasst hat. `markerOnly` (M15): sichtbare Spalten eines Folgeteils, in denen
   * nichts Eigenes steht (höchstens die Kennzeichnung); sie bekommen keine Klickfläche.
   */
  | {
      readonly type: 'row';
      readonly row: ReportRow;
      readonly cells: Cells;
      readonly height: number;
      readonly continued: boolean;
      readonly markerOnly?: ReadonlySet<number> | undefined;
    }
  /** Über alle Spalten laufende Titelzeile (Gruppe innerhalb der durchlaufenden Verbindungsliste). */
  | { readonly type: 'title'; readonly lines: readonly string[]; readonly height: number };

/** Umbrochene Texte je Zelle (ADR 0077). */
type Cells = readonly (readonly string[])[];

interface PlannedPage {
  readonly title: string;
  /** Gruppenkopf über der Tabelle (Klemmen-/Kabelplan), umbrochen, oder `null`. */
  readonly heading: readonly string[] | null;
  readonly functionNodeId: EntityId | null;
  readonly locationNodeId: EntityId | null;
  readonly lines: PlannedLine[];
}

const L = ReportLayoutConstants;

/** Zeilenabstand umbrochener Texte: 1,6 × Versalhöhe. */
const lineStep = (textHeight: number): number =>
  Math.floor(
    (textHeight * ReportPageConstants.wrapStepNumerator) / ReportPageConstants.wrapStepDenominator,
  );

/** Höhe einer Zeile mit `count` Textzeilen; mit einer Zeile genau `base`. */
const blockHeight = (base: number, textHeight: number, count: number): number =>
  base + (Math.max(1, count) - 1) * lineStep(textHeight);

const cellLines = (cells: Cells): number => cells.reduce((n, c) => Math.max(n, c.length), 1);

const rowBlock = (cells: Cells): number => blockHeight(L.rowHeight, L.textHeight, cellLines(cells));

interface Wrapper {
  /** Text auf `available` (Zellenbreite ohne Innenrand) umbrechen. */
  readonly wrap: (text: string, available: number, height: number) => readonly string[];
  readonly heading: (text: string) => readonly string[];
  readonly header: Extract<PlannedLine, { type: 'header' }>;
  readonly row: (row: ReportRow) => Cells;
}

function createWrapper(table: ReportTable, g: PageGeometry): Wrapper {
  const fullText = g.area.width - 2 * L.cellPadding;
  const wrap = (text: string, available: number, height: number): readonly string[] =>
    wrapText(g.metrics, text, reserveWidth(available), height);
  const cellsOf = (textOf: (column: number) => string, height: number): Cells =>
    g.visible.map((col, v) => {
      const text = textOf(col);
      if (text === '') return [];
      // Werte werden nie getrennt, sondern wie bisher gestaucht.
      return isValueText(text) ? [text] : wrap(text, columnWidth(g.bounds, v), height);
    });
  const header = cellsOf((col) => table.columns[col]?.header ?? '', L.headerTextHeight);
  return {
    wrap,
    heading: (text) => wrap(text, fullText, L.groupTitleTextHeight),
    header: {
      type: 'header',
      cells: header,
      height: blockHeight(L.headerRowHeight, L.headerTextHeight, cellLines(header)),
    },
    row: (row) =>
      isTextRow(row)
        ? [wrap(warningText(row, g), fullText, L.textHeight)]
        : cellsOf((col) => row.cells[col] ?? '', L.textHeight),
  };
}

/** Sichtbare Spalte für die Kennzeichnung: Positionsspalte, sonst die breiteste, in die sie passt. */
function markerColumn(
  table: ReportTable,
  g: PageGeometry,
  wrapper: Wrapper,
  marker: string,
  candidates: readonly number[],
): number {
  const oneLine = (v: number): boolean =>
    wrapper.wrap(marker, columnWidth(g.bounds, v), L.textHeight).length === 1;
  const widest = [...candidates].sort(
    (a, b) => columnWidth(g.bounds, b) - columnWidth(g.bounds, a) || a - b,
  );
  const position = candidates.find((v) => table.columns[g.visible[v] ?? -1]?.key === 'position');
  if (position !== undefined && oneLine(position)) return position;
  return widest.find(oneLine) ?? widest[0] ?? 0;
}

/**
 * Teil einer Zeile ab Textzeile `offset`, höchstens `room` Textzeilen. Folgeteile tragen nur die
 * Fortsetzungen und die Kennzeichnung, also Mengen und Preise nicht noch einmal (ADR 0077).
 */
function rowSegment(
  table: ReportTable,
  g: PageGeometry,
  wrapper: Wrapper,
  row: ReportRow,
  cells: Cells,
  offset: number,
  room: number,
): { readonly cells: Cells; readonly used: number } {
  const window = (count: number): string[][] => cells.map((c) => c.slice(offset, offset + count));
  if (offset === 0) return { cells: window(room), used: room };
  const marker = continuationMarker(table, row);
  const textRow = isTextRow(row);
  const out = window(room);
  const free = textRow ? [] : out.flatMap((c, v) => (c.length === 0 ? [v] : []));
  if (free.length > 0) {
    const column = markerColumn(table, g, wrapper, marker, free);
    out[column] = wrapper.wrap(marker, columnWidth(g.bounds, column), L.textHeight).slice(0, room);
    return { cells: out, used: room };
  }
  // Keine freie Spalte: die Kennzeichnung steht als eigene Textzeile davor.
  const column = textRow ? 0 : markerColumn(table, g, wrapper, marker, [...cells.keys()]);
  const width = textRow ? g.area.width - 2 * L.cellPadding : columnWidth(g.bounds, column);
  const lead = wrapper.wrap(marker, width, L.textHeight);
  const used = Math.max(1, room - lead.length);
  return {
    cells: window(used).map((c, v) => [...(v === column ? lead : lead.map(() => '')), ...c]),
    used,
  };
}

function* planPages(
  table: ReportTable,
  g: PageGeometry,
  wrapper: Wrapper,
  perGroup: boolean,
): Steps<PlannedPage[]> {
  const { area } = g;
  const { language } = table;
  const continued = (title: string): string => reportText(language, 'page.continued', { title });
  const pages: PlannedPage[] = [];
  // Schreibmarke der aktuellen Seite (Objekt, damit die Hilfsfunktionen sie fortschreiben).
  const cursor = { y: 0, hasRow: false };

  const headingHeight = (heading: readonly string[] | null): number =>
    heading === null ? 0 : blockHeight(L.groupTitleHeight, L.groupTitleTextHeight, heading.length);
  const titleLine = (text: string): Extract<PlannedLine, { type: 'title' }> => {
    const lines = wrapper.heading(text);
    return { type: 'title', lines, height: headingHeight(lines) };
  };
  const open = (
    title: string,
    headingText: string | null,
    structure: ReportGroup | null = null,
  ): PlannedPage => {
    const heading = headingText === null ? null : wrapper.heading(headingText);
    const p: PlannedPage = {
      title,
      heading,
      functionNodeId: structure?.functionNodeId ?? null,
      locationNodeId: structure?.locationNodeId ?? null,
      lines: [wrapper.header],
    };
    pages.push(p);
    cursor.y = area.y + headingHeight(heading) + wrapper.header.height;
    cursor.hasRow = false;
    return p;
  };
  // Eine Zeile passt, wenn sie über der Unterkante endet; auf einer Seite ohne Datenzeile wird
  // mindestens eine gesetzt (Fortschritt auch bei winzigem Zeichenbereich).
  const place = (current: PlannedPage, line: PlannedLine): boolean => {
    if (cursor.hasRow && cursor.y + line.height > area.bottom) return false;
    current.lines.push(line);
    cursor.y += line.height;
    if (line.type === 'row') cursor.hasRow = true;
    return true;
  };

  /**
   * Zeile setzen und bei Bedarf auf neuen Seiten (`next`) fortsetzen; `emptyTop` ist die Schreibmarke
   * einer frischen Folgeseite. Eine Zeile, die auf eine leere Seite passt, wird nicht geteilt.
   */
  const placeRow = (
    start: PlannedPage,
    row: ReportRow,
    next: () => PlannedPage,
    emptyTop: number,
  ): PlannedPage => {
    let current = start;
    const cells = wrapper.row(row);
    const count = cellLines(cells);
    const height = rowBlock(cells);
    const whole: PlannedLine = { type: 'row', row, cells, height, continued: false };
    if (count === 1 || cursor.y + height <= area.bottom || emptyTop + height <= area.bottom) {
      if (!place(current, whole)) {
        current = next();
        place(current, whole);
      }
      return current;
    }
    const step = lineStep(L.textHeight);
    let offset = 0;
    while (offset < count) {
      let room = Math.floor((area.bottom - cursor.y - L.rowHeight) / step) + 1;
      if (room < 1) {
        if (cursor.hasRow) {
          current = next();
          continue;
        }
        room = 1;
      }
      const part = rowSegment(table, g, wrapper, row, cells, offset, room);
      const own = cells.map((c) => c.slice(offset, offset + part.used).some((t) => t !== ''));
      const line: PlannedLine = {
        type: 'row',
        row,
        cells: part.cells,
        height: rowBlock(part.cells),
        continued: offset > 0,
        markerOnly: new Set(own.flatMap((has, v) => (has ? [] : [v]))),
      };
      current.lines.push(line);
      cursor.y += line.height;
      cursor.hasRow = true;
      offset += part.used;
      if (offset < count) current = next();
    }
    return current;
  };

  // Verbindungsliste: eine durchlaufende Folge von Seiten, beginnend mit der ersten.
  let running: PlannedPage | null = perGroup ? null : open(table.title, null);
  for (const group of table.groups) {
    if (perGroup || running === null) {
      const pageTitle = group.key === '' ? table.title : `${table.title} ${group.key}`;
      const heading = group.title === '' ? null : group.title;
      const followHeading = heading === null ? null : continued(heading);
      const emptyTop =
        area.y +
        headingHeight(followHeading === null ? null : wrapper.heading(followHeading)) +
        wrapper.header.height;
      const next = (): PlannedPage => open(pageTitle, followHeading, group);
      let current = open(pageTitle, heading, group);
      for (const row of group.rows) {
        yield;
        current = placeRow(current, row, next, emptyTop);
      }
    } else {
      let current: PlannedPage = running;
      const title = group.title === '' ? null : titleLine(group.title);
      const follow = title === null ? null : titleLine(continued(group.title));
      const emptyTop = area.y + wrapper.header.height + (follow?.height ?? 0);
      const next = (): PlannedPage => {
        const page = open(table.title, null);
        if (follow !== null) place(page, follow);
        return page;
      };
      if (title !== null && cursor.hasRow) {
        // Die Titelzeile bleibt nie allein am Seitenende.
        const first = group.rows[0];
        const height = first === undefined ? L.rowHeight : rowBlock(wrapper.row(first));
        const need = emptyTop + height <= area.bottom ? height : L.rowHeight;
        if (cursor.y + title.height + need > area.bottom) current = open(table.title, null);
      }
      if (title !== null) place(current, title);
      for (const row of group.rows) {
        yield;
        current = placeRow(current, row, next, emptyTop);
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

/** Breite der sichtbaren Spalte `v` ohne Innenrand. */
const columnWidth = (bounds: readonly number[], v: number): number =>
  (bounds[v + 1] ?? 0) - (bounds[v] ?? 0) - 2 * L.cellPadding;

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
  /** Umbrochener Text ab `top`: erste Zeile mittig in `base`, weitere im Zeilenabstand darunter. */
  const block = (
    lines: readonly string[],
    x: number,
    top: number,
    base: number,
    height: number,
    hAlign: TextHAlign,
    available: number,
  ): void => {
    lines.forEach((text, j) => {
      if (text === '') return;
      const cy = top + Math.floor(base / 2) + j * lineStep(height);
      texts.push(
        textGraphic(x, cy, text, height, hAlign, fitTextWidth(metrics, text, available, height)),
      );
    });
  };

  if (page.heading !== null) {
    block(
      page.heading,
      area.x + pad,
      y,
      L.groupTitleHeight,
      L.groupTitleTextHeight,
      'left',
      fullText,
    );
    y += blockHeight(L.groupTitleHeight, L.groupTitleTextHeight, page.heading.length);
  }

  const blockTop = y;
  const tops: number[] = [];
  for (const line of page.lines) {
    tops.push(y);
    y += line.height;
  }
  const blockBottom = y;

  // Kopfzeile hinterlegt
  graphics.push({
    kind: 'rect',
    x: area.x,
    y: blockTop,
    width: area.width,
    height: page.lines[0]?.height ?? L.headerRowHeight,
    strokeWidth: null,
    fill: ReportPageConstants.headerFill,
  });
  // Waagerechte Linien zwischen den Zeilen
  for (let i = 1; i < tops.length; i++) {
    const ty = tops[i] ?? 0;
    graphics.push({ kind: 'line', x1: area.x, y1: ty, x2: right, y2: ty, width: L.lineWidth });
    const line = page.lines[i];
    if (line?.type === 'row' && line.row.kind === 'sum' && !line.continued) {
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
    if (line.type === 'title') {
      block(
        line.lines,
        area.x + pad,
        top,
        L.groupTitleHeight,
        L.groupTitleTextHeight,
        'left',
        fullText,
      );
      return;
    }
    if (line.type === 'row' && isTextRow(line.row)) {
      block(line.cells[0] ?? [], area.x + pad, top, L.rowHeight, L.textHeight, 'left', fullText);
      return;
    }
    const textHeight = line.type === 'header' ? L.headerTextHeight : L.textHeight;
    const base = line.type === 'header' ? L.headerRowHeight : L.rowHeight;
    visible.forEach((col, v) => {
      const column = table.columns[col];
      if (column === undefined) return;
      const left = bounds[v] ?? area.x;
      const cellRight = bounds[v + 1] ?? right;
      block(
        line.cells[v] ?? [],
        cellAnchor(column.align, left, cellRight),
        top,
        base,
        textHeight,
        column.align,
        cellRight - left - 2 * pad,
      );
    });
  });

  return [...graphics, ...texts];
}

/**
 * M15 (ADR 0093): Klickflächen der Zellen mit Sprungziel. Die Fläche ist die Zelle des Zeilenteils, der Text
 * der Zelle liegt also immer darin.
 */
function pageLinks(page: PlannedPage, g: PageGeometry): ReportPageLink[] {
  const links: ReportPageLink[] = [];
  let y = g.area.y;
  if (page.heading !== null) {
    y += blockHeight(L.groupTitleHeight, L.groupTitleTextHeight, page.heading.length);
  }
  for (const line of page.lines) {
    const targets = line.type === 'row' && !isTextRow(line.row) ? line.row.targets : undefined;
    if (line.type === 'row' && targets !== undefined) {
      g.visible.forEach((col, v) => {
        const target = targets[col];
        if (target === undefined || target === null || line.markerOnly?.has(v) === true) return;
        if ((line.cells[v] ?? []).every((t) => t === '')) return;
        links.push({
          box: {
            minX: g.bounds[v] ?? g.area.x,
            minY: y,
            maxX: g.bounds[v + 1] ?? g.area.x + g.area.width,
            maxY: y + line.height,
          },
          target,
        });
      });
    }
    y += line.height;
  }
  return links.slice(0, PdfLinkLimits.maxLinksPerPage);
}

/** Berichte, die auf Annahmen beruhen, und ihr Text dazu. */
const Footers: Partial<Record<ReportTable['kind'], string>> = {
  cabinetWiringList: 'assumptions.wireLength',
  cabinetDuctList: 'assumptions.ductFill',
};

/**
 * Fußzeile zu den Annahmen (nur Ansicht und PDF, nicht in CSV/XLSX). Sie steht im Randabstand unter der
 * Tabelle, die Seitenaufteilung bleibt darum gleich.
 */
function footerGraphics(table: ReportTable, g: PageGeometry): ReportGraphic[] {
  const key = Footers[table.kind];
  if (key === undefined) return [];
  const text = reportText(table.language, key);
  return [
    textGraphic(
      g.area.x + L.cellPadding,
      g.area.bottom + ReportPageConstants.footerOffset,
      text,
      L.textHeight,
      'left',
      fitTextWidth(g.metrics, text, g.area.width - 2 * L.cellPadding, L.textHeight),
    ),
  ];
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
 * - Texte mit Reserve gestaucht (`fitTextWidth`), nie abgeschnitten. Müsste ein Text unter den Faktor 3/4,
 *   wird er umgebrochen; die Zeile wird so hoch wie ihre höchste Zelle und läuft, wenn sie auf keine leere
 *   Seite passt, mit Kennzeichnung auf der nächsten weiter (ADR 0077).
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
  return drain(layoutTemplateTableSteps(source, ctx, options));
}

/** `layoutTemplateTable` in Schritten (ADR 0076), mit demselben Ergebnis. */
export function* layoutTemplateTableSteps(
  source: ReportTable,
  ctx: ReportLayoutContext,
  options: Partial<LayoutTableOptions> = {},
): Steps<readonly ReportPageLayout[]> {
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
  const bounds = yield* fitColumns({
    table,
    visible,
    bounds: distributeColumns(
      visible.map((i) => table.columns[i]?.width ?? 0),
      area.x,
      area.width,
    ),
    metrics: ctx.metrics,
    textHeight: L.textHeight,
    padding: L.cellPadding,
    isTextRow,
  });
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
    readonly links?: readonly ReportPageLink[];
  }[] = [];
  if (rowCount === 0) {
    contents.push({
      title: table.title,
      functionNodeId: null,
      locationNodeId: null,
      graphics: emptyPageGraphics(table, geometry),
    });
  } else {
    const wrapper = createWrapper(table, geometry);
    for (const p of yield* planPages(table, geometry, wrapper, perGroup)) {
      yield;
      const links = pageLinks(p, geometry);
      contents.push({
        ...(links.length === 0 ? {} : { links }),
        title: p.title,
        functionNodeId: p.functionNodeId,
        locationNodeId: p.locationNodeId,
        graphics: [...drawPage(p, table, geometry), ...footerGraphics(table, geometry)],
      });
    }
  }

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
    ...(c.links === undefined ? {} : { links: c.links }),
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
