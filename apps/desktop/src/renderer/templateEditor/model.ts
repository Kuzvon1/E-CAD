/** Reine Logik des Schriftfeld-Editors (M15, ADR 0096): Lage, Treffer, Griffe, Zahlen, Beschriftungen. */
import { buildFrameItems, boundsOfCommands, fontTextMetrics, textCommands } from '@ecad/render';
import type {
  Box,
  Point,
  TemplateElementRef,
  TemplateGraphic,
  TitleBlockDefinition,
  TitleBlockFieldSource,
  DisplayItem,
} from '@ecad/core/contracts';

export type TemplateTool = 'select' | 'line' | 'rectangle' | 'text' | 'field';
export const TemplateTools: readonly TemplateTool[] = [
  'select',
  'line',
  'rectangle',
  'text',
  'field',
];

export type Translate = (key: string, params?: Record<string, string | number | boolean>) => string;

export const DefaultTextHeight = 250;
export const DefaultLineWidth = 25;
/** Kleinste Ausdehnung beim Ziehen eines Griffs (1 mm). */
const MinExtent = 100;

export const sameRef = (a: TemplateElementRef, b: TemplateElementRef): boolean =>
  a.type === 'graphic'
    ? b.type === 'graphic' && a.index === b.index
    : b.type === 'field' && a.key === b.key;

export const refId = (ref: TemplateElementRef): string =>
  ref.type === 'graphic' ? `g${String(ref.index)}` : `f${ref.key}`;

/** Alle Elemente in Zeichenreihenfolge: Grafik zuerst, Felder darüber. */
export function allRefs(draft: TitleBlockDefinition): TemplateElementRef[] {
  return [
    ...draft.titleBlock.graphics.map((_, index): TemplateElementRef => ({
      type: 'graphic',
      index,
    })),
    ...draft.titleBlock.fields.map((f): TemplateElementRef => ({ type: 'field', key: f.key })),
  ];
}

export const graphicOf = (
  draft: TitleBlockDefinition,
  ref: TemplateElementRef,
): TemplateGraphic | undefined =>
  ref.type === 'graphic' ? draft.titleBlock.graphics[ref.index] : undefined;

export const fieldOf = (draft: TitleBlockDefinition, ref: TemplateElementRef) =>
  ref.type === 'field' ? draft.titleBlock.fields.find((f) => f.key === ref.key) : undefined;

export const existingRefs = (
  draft: TitleBlockDefinition,
  refs: readonly TemplateElementRef[],
): TemplateElementRef[] =>
  refs.filter((r) => graphicOf(draft, r) !== undefined || fieldOf(draft, r) !== undefined);

// --- Anzeige ------------------------------------------------------------------------------

export interface DrawOptions {
  /** Text eines Felds; leer = nichts zeichnen. */
  readonly fieldText: (source: string) => string;
  readonly translate: (key: string) => string;
}

/** Nur das Schriftfeld in lokalen Koordinaten, mit den Zeichenfunktionen der Seiten. */
export function titleBlockItems(draft: TitleBlockDefinition, options: DrawOptions): DisplayItem[] {
  const { width, height } = draft.titleBlock;
  return buildFrameItems({
    // Der Aufbau liest die Seite nicht; die Felder löst `fields` auf.
    page: undefined as never,
    template: {
      id: 'draft',
      name: '',
      builtinKey: null,
      definition: {
        ...draft,
        frame: {
          margins: { left: 0, top: 0, right: 0, bottom: 0 },
          lineWidth: draft.frame.lineWidth,
          zones: null,
        },
      },
    },
    sheetWidth: width,
    sheetHeight: height,
    layers: new Map(),
    metrics: fontTextMetrics,
    fields: { resolve: options.fieldText },
    translate: options.translate,
  });
}

// --- Lage und Treffer ---------------------------------------------------------------------

export function graphicText(g: Extract<TemplateGraphic, { kind: 'text' }>, translate: Translate) {
  const translated = g.labelKey === null ? '' : translate(g.labelKey);
  return translated === '' || translated === g.labelKey ? g.content : translated;
}

/** Umschließender Kasten in lokalen Koordinaten; `undefined` für unbekannte Verweise. */
export function elementBox(
  draft: TitleBlockDefinition,
  ref: TemplateElementRef,
  options: DrawOptions,
): Box | undefined {
  const textBox = (anchor: Point, commands: ReturnType<typeof textCommands>, h: number): Box =>
    commands.length === 0
      ? { minX: anchor.x, minY: anchor.y - h, maxX: anchor.x + h, maxY: anchor.y }
      : boundsOfCommands(commands, fontTextMetrics);
  const field = fieldOf(draft, ref);
  if (field !== undefined) {
    return textBox(
      field.position,
      textCommands(
        { ...field, content: options.fieldText(field.source), rotation: 0 },
        '#000000',
        fontTextMetrics,
      ),
      field.height,
    );
  }
  const g = graphicOf(draft, ref);
  switch (g?.kind) {
    case undefined:
      return undefined;
    case 'line':
      return {
        minX: Math.min(g.start.x, g.end.x),
        minY: Math.min(g.start.y, g.end.y),
        maxX: Math.max(g.start.x, g.end.x),
        maxY: Math.max(g.start.y, g.end.y),
      };
    case 'rectangle':
    case 'image':
      return {
        minX: g.origin.x,
        minY: g.origin.y,
        maxX: g.origin.x + g.width,
        maxY: g.origin.y + g.height,
      };
    case 'text':
      return textBox(
        g.position,
        textCommands(
          { ...g, content: graphicText(g, options.translate) },
          '#000000',
          fontTextMetrics,
        ),
        g.height,
      );
  }
}

const inBox = (p: Point, box: Box, tolerance: number): boolean =>
  p.x >= box.minX - tolerance &&
  p.x <= box.maxX + tolerance &&
  p.y >= box.minY - tolerance &&
  p.y <= box.maxY + tolerance;

function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t =
    length === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Oberstes Element unter dem Zeiger: Felder vor Grafik, später gezeichnete zuerst. */
export function hitTest(
  draft: TitleBlockDefinition,
  point: Point,
  tolerance: number,
  options: DrawOptions,
): TemplateElementRef | undefined {
  return [...allRefs(draft)].reverse().find((ref) => {
    const g = graphicOf(draft, ref);
    if (g?.kind === 'line') return segmentDistance(point, g.start, g.end) <= tolerance;
    const box = elementBox(draft, ref, options);
    if (box === undefined || !inBox(point, box, tolerance)) return false;
    if (g?.kind === 'rectangle' && g.fill === null) {
      // Ungefüllt: nur die Linien, sonst verdeckt ein Außenrahmen alles.
      return !(
        point.x > box.minX + tolerance &&
        point.x < box.maxX - tolerance &&
        point.y > box.minY + tolerance &&
        point.y < box.maxY - tolerance
      );
    }
    return true;
  });
}

/** Elemente, die ganz im Auswahlrahmen liegen. */
export function refsInside(
  draft: TitleBlockDefinition,
  area: Box,
  options: DrawOptions,
): TemplateElementRef[] {
  return allRefs(draft).filter((ref) => {
    const box = elementBox(draft, ref, options);
    return (
      box !== undefined &&
      box.minX >= area.minX &&
      box.maxX <= area.maxX &&
      box.minY >= area.minY &&
      box.maxY <= area.maxY
    );
  });
}

// --- Fang -----------------------------------------------------------------------------------

export const snapValue = (value: number, step: number): number =>
  step <= 0 ? Math.round(value) : Math.round(value / step) * step;

export const snapPoint = (p: Point, step: number): Point => ({
  x: snapValue(p.x, step) + 0,
  y: snapValue(p.y, step) + 0,
});

/** Endpunkte, Ecken und die Ecken des Schriftfelds gehen vor dem Raster. */
export function snapInDraft(
  draft: TitleBlockDefinition,
  raw: Point,
  step: number,
  tolerance: number,
): Point {
  const { width, height, graphics } = draft.titleBlock;
  const corners = (b: Box): Point[] => [
    { x: b.minX, y: b.minY },
    { x: b.maxX, y: b.minY },
    { x: b.minX, y: b.maxY },
    { x: b.maxX, y: b.maxY },
  ];
  const points = corners({ minX: 0, minY: 0, maxX: width, maxY: height });
  for (const g of graphics) {
    if (g.kind === 'line') points.push(g.start, g.end);
    else if (g.kind !== 'text') {
      points.push(
        ...corners({
          minX: g.origin.x,
          minY: g.origin.y,
          maxX: g.origin.x + g.width,
          maxY: g.origin.y + g.height,
        }),
      );
    }
  }
  let best: Point | undefined;
  let distance = tolerance;
  for (const p of points) {
    const d = Math.hypot(p.x - raw.x, p.y - raw.y);
    if (d <= distance) {
      best = p;
      distance = d;
    }
  }
  return best ?? snapPoint(raw, step);
}

// --- Griffe -------------------------------------------------------------------------------

export type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'start' | 'end';

export interface Handle {
  readonly id: HandleId;
  readonly point: Point;
}

/** Griffe eines einzeln gewählten Elements; Texte haben keine (Höhe steht rechts als Zahl). */
export function handlesOf(
  draft: TitleBlockDefinition,
  ref: TemplateElementRef,
  options: DrawOptions,
): Handle[] {
  const g = graphicOf(draft, ref);
  if (g?.kind === 'line') {
    return [
      { id: 'start', point: g.start },
      { id: 'end', point: g.end },
    ];
  }
  if (g?.kind === 'text') return [];
  const box = elementBox(draft, ref, options);
  if (box === undefined) return [];
  const mx = (box.minX + box.maxX) / 2;
  const my = (box.minY + box.maxY) / 2;
  const at = (id: HandleId, x: number, y: number): Handle => ({ id, point: { x, y } });
  // Ein Feld ändert nur seine größte Breite.
  if (ref.type === 'field') return [at('w', box.minX, my), at('e', box.maxX, my)];
  return [
    at('nw', box.minX, box.minY),
    at('n', mx, box.minY),
    at('ne', box.maxX, box.minY),
    at('e', box.maxX, my),
    at('se', box.maxX, box.maxY),
    at('s', mx, box.maxY),
    at('sw', box.minX, box.maxY),
    at('w', box.minX, my),
  ];
}

/**
 * Neuer Kasten beim Ziehen eines Griffs. Mit `ratio` (Breite/Höhe, Bilder) bleibt das Seitenverhältnis, die
 * gegenüberliegende Seite bleibt stehen.
 */
export function dragBox(box: Box, handle: HandleId, to: Point, ratio?: number): Box {
  let { minX, minY, maxX, maxY } = box;
  if (handle.includes('w')) minX = Math.min(to.x, maxX - MinExtent);
  if (handle.includes('e')) maxX = Math.max(to.x, minX + MinExtent);
  if (handle.startsWith('n')) minY = Math.min(to.y, maxY - MinExtent);
  if (handle.startsWith('s')) maxY = Math.max(to.y, minY + MinExtent);
  if (ratio === undefined) return { minX, minY, maxX, maxY };
  const vertical = handle === 'n' || handle === 's';
  const width = vertical ? (maxY - minY) * ratio : maxX - minX;
  const height = width / ratio;
  if (handle.includes('w')) minX = maxX - width;
  else maxX = minX + width;
  if (handle.startsWith('n')) minY = maxY - height;
  else maxY = minY + height;
  return {
    minX: Math.round(minX),
    minY: Math.round(minY),
    maxX: Math.round(maxX),
    maxY: Math.round(maxY),
  };
}

// --- Zahlen in mm --------------------------------------------------------------------------

export function formatMm(value: number, language: string): string {
  const text = String(Number((value / 100).toFixed(2)));
  return language === 'de' ? text.replace('.', ',') : text;
}

/** mm mit Komma oder Punkt → 1/100 mm; `null` = keine Zahl. */
export function parseMm(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100);
}

// --- Beschriftungen ------------------------------------------------------------------------

/** Bekannte Schlüssel haben den Namen aus den Dialogen, andere stehen als Schlüssel da. */
export function customName(source: string, t: Translate): string | null {
  const property = source.startsWith('project.property.');
  if (!property && !source.startsWith('page.field.')) return null;
  const key = source.slice(property ? 'project.property.'.length : 'page.field.'.length);
  const textKey = property
    ? `propertyKeys.${key}`
    : key === 'drawnBy' || key === 'date'
      ? `dialogs.page.${key}`
      : '';
  if (textKey === '') return key;
  const text = t(textKey);
  if (text !== textKey) return text;
  return key === 'company' ? t('titleBlock.labels.company') : key;
}

/** Deutscher bzw. englischer Name einer Feldquelle. */
export function sourceLabel(source: TitleBlockFieldSource, t: Translate): string {
  const custom = customName(source, t);
  if (custom !== null) {
    const kind = source.startsWith('page.') ? 'pageField' : 'projectProperty';
    return `${t(`templateEditor.${kind}`)}: ${custom}`;
  }
  const line = /^(project|page)\.revision\.(\d+)\.(\w+)$/.exec(source);
  if (line !== null) {
    const [, scope = 'project', row = '1', column = 'label'] = line;
    return t(`templateEditor.revisionRow.${scope}`, {
      row,
      column: t(`templateEditor.revisionColumn.${column}`),
    });
  }
  return t(`templateEditor.source.${source}`);
}

/** Sehr langer Text für die Vorschau; Zähler bleiben kurz. */
export function longText(source: string, example: string, sample: string): string {
  if (source === 'page.number' || source === 'page.index' || source === 'page.count') return '9999';
  if (source === 'page.format') return example;
  return `${example} ${sample}`.trim();
}
