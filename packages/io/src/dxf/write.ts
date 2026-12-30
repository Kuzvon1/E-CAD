import type {
  DisplayItem,
  DrawCommand,
  DxfWriteOptions,
  EcadResult,
  LineType,
  PageDisplayList,
  ResolvedStroke,
  WriteDxf,
} from '@ecad/core';
import { DxfVersion, LineTypePatterns, ecadError, err, ok } from '@ecad/core';
import { ByteBuilder } from '../bytes';
import { validatePages } from '../validate';
import { nearestAci } from './colors';
import { cp1252Byte, escapeDxfText } from './text';

/**
 * DXF-Schreiber (ADR 0052, Contract `WriteDxf`): ASCII, `AC1015`, Millimeter, y nach oben.
 *
 * Aufbau: HEADER, CLASSES, TABLES, BLOCKS, ENTITIES, OBJECTS. Handles werden in fester Reihenfolge
 * vergeben, es gibt keine Zeitstempel: gleiche Eingabe → gleiche Bytes. Längen werden als ganze 1/100 mm
 * geführt und ohne Gleitkommarundung als Dezimalzahl ausgegeben.
 */

export const DxfWriteLimits = {
  maxScale: 10_000,
  maxLayerNameLength: 255,
} as const;

/** Zulässige Linienstärken der Gruppe 370 (1/100 mm). */
const LineWeights = [
  0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200,
  211,
] as const;

function lineWeight(width: number): number {
  let best = 0;
  for (const w of LineWeights) if (Math.abs(w - width) < Math.abs(best - width)) best = w;
  return best;
}

/** Ganze Zahl in 1/10^`decimals` als Dezimalzahl mit genau `decimals` Nachkommastellen. */
function fixed(value: number, decimals: 2 | 3): string {
  const unit = decimals === 2 ? 100 : 1000;
  const abs = Math.abs(value);
  const fraction = String(abs % unit).padStart(decimals, '0');
  return `${value < 0 ? '-' : ''}${Math.floor(abs / unit)}.${fraction}`;
}

const mm = (v: number): string => fixed(v, 2);
const deg = (v: number): string => fixed(v, 3);
/** Winkel in 1/1000 Grad auf [0, 360000). */
const turn = (v: number): number => ((v % 360_000) + 360_000) % 360_000;

/** Gruppencode/Wert-Paare; Textwerte müssen schon maskiert sein. */
class Groups {
  readonly lines: string[] = [];

  add(...pairs: (number | string)[]): void {
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      this.lines.push(String(pairs[i]).padStart(3, ' '), String(pairs[i + 1]));
    }
  }
}

class Handles {
  private last = 0;
  next(): string {
    this.last++;
    return this.last.toString(16).toUpperCase();
  }
  /** `$HANDSEED`: erster freier Handle. */
  seed(): string {
    return (this.last + 1).toString(16).toUpperCase();
  }
}

interface LineStyle {
  readonly name: string;
  /** Strich- und Lückenlängen in 1/100 mm (abwechselnd, beginnend mit Strich). */
  readonly pattern: readonly number[];
}

const Continuous: LineStyle = { name: 'CONTINUOUS', pattern: [] };

const lineStyleNames: Readonly<Record<LineType, string>> = {
  solid: 'SOLID',
  dashed: 'DASHED',
  dotted: 'DOTTED',
  dashDot: 'DASHDOT',
  dashDotDot: 'DASHDOTDOT',
};

interface EntityProps {
  readonly layer: string;
  readonly color: string;
  readonly stroke: ResolvedStroke | null;
}

class EntityWriter {
  readonly groups = new Groups();
  readonly lineStyles = new Map<string, LineStyle>();
  readonly bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };

  constructor(
    private readonly handles: Handles,
    private readonly owner: string,
    private readonly height: number,
    private readonly scale: number,
  ) {}

  private x(v: number): number {
    const r = v * this.scale;
    this.bounds.minX = Math.min(this.bounds.minX, r);
    this.bounds.maxX = Math.max(this.bounds.maxX, r);
    return r;
  }

  private y(v: number): number {
    const r = (this.height - v) * this.scale;
    this.bounds.minY = Math.min(this.bounds.minY, r);
    this.bounds.maxY = Math.max(this.bounds.maxY, r);
    return r;
  }

  private lineStyle(stroke: ResolvedStroke): LineStyle {
    const pattern = LineTypePatterns[stroke.lineType];
    if (pattern.length === 0 || stroke.width === 0) return Continuous;
    const name = `ECAD_${lineStyleNames[stroke.lineType]}_${stroke.width}`;
    let style = this.lineStyles.get(name);
    if (!style) {
      style = { name, pattern: pattern.map((p) => p * stroke.width * this.scale) };
      this.lineStyles.set(name, style);
    }
    return style;
  }

  private start(type: string, props: EntityProps): void {
    const g = this.groups;
    g.add(0, type, 5, this.handles.next(), 330, this.owner, 100, 'AcDbEntity', 8, props.layer);
    if (props.stroke) g.add(6, this.lineStyle(props.stroke).name);
    g.add(62, nearestAci(props.color));
    if (props.stroke) g.add(370, lineWeight(props.stroke.width));
  }

  line(props: EntityProps, x1: number, y1: number, x2: number, y2: number): void {
    this.start('LINE', props);
    this.groups.add(100, 'AcDbLine', 10, mm(this.x(x1)), 20, mm(this.y(y1)), 30, '0.00');
    this.groups.add(11, mm(this.x(x2)), 21, mm(this.y(y2)), 31, '0.00');
  }

  polyline(props: EntityProps, points: readonly number[], closed: boolean): void {
    this.start('LWPOLYLINE', props);
    const g = this.groups;
    g.add(100, 'AcDbPolyline', 90, points.length / 2, 70, closed ? 1 : 0, 43, '0.00');
    for (let i = 0; i < points.length; i += 2) {
      g.add(10, mm(this.x(points[i] ?? 0)), 20, mm(this.y(points[i + 1] ?? 0)));
    }
  }

  private circleData(cx: number, cy: number, r: number): void {
    const x = this.x(cx);
    const y = this.y(cy);
    this.x(cx - r);
    this.x(cx + r);
    this.y(cy - r);
    this.y(cy + r);
    this.groups.add(100, 'AcDbCircle', 10, mm(x), 20, mm(y), 30, '0.00', 40, mm(r * this.scale));
  }

  circle(props: EntityProps, cx: number, cy: number, r: number): void {
    this.start('CIRCLE', props);
    this.circleData(cx, cy, r);
  }

  /** Winkel der Display-Liste (y unten) → DXF gegen den Uhrzeigersinn. */
  arc(props: EntityProps, cx: number, cy: number, r: number, start: number, sweep: number): void {
    const from = turn(sweep > 0 ? -(start + sweep) : -start);
    const end = turn(from + Math.abs(sweep)) || 360_000;
    this.start('ARC', props);
    this.circleData(cx, cy, r);
    this.groups.add(100, 'AcDbArc', 50, deg(from), 51, deg(end));
  }

  private hatchStart(props: EntityProps): void {
    this.start('HATCH', props);
    const g = this.groups;
    g.add(100, 'AcDbHatch', 10, '0.00', 20, '0.00', 30, '0.00');
    g.add(210, '0.0', 220, '0.0', 230, '1.0', 2, 'SOLID', 70, 1, 71, 0, 91, 1, 92, 3);
  }

  private hatchEnd(): void {
    this.groups.add(97, 0, 75, 0, 76, 1, 98, 0);
  }

  hatchPolygon(props: EntityProps, points: readonly number[]): void {
    this.hatchStart(props);
    const g = this.groups;
    g.add(72, 0, 73, 1, 93, points.length / 2);
    for (let i = 0; i < points.length; i += 2) {
      g.add(10, mm(this.x(points[i] ?? 0)), 20, mm(this.y(points[i + 1] ?? 0)));
    }
    this.hatchEnd();
  }

  /** Vollkreis als Randpfad aus zwei Halbkreisen (Ausbuchtung 1). */
  hatchCircle(props: EntityProps, cx: number, cy: number, r: number): void {
    this.hatchStart(props);
    const g = this.groups;
    g.add(72, 1, 73, 1, 93, 2);
    for (const side of [-r, r]) g.add(10, mm(this.x(cx + side)), 20, mm(this.y(cy)), 42, '1.0');
    this.hatchEnd();
  }

  text(layer: string, c: Extract<DrawCommand, { op: 'text' }>): void {
    if (c.text.length === 0) return;
    this.start('TEXT', { layer, color: c.color, stroke: null });
    const g = this.groups;
    const x = mm(this.x(c.x));
    const y = mm(this.y(c.y));
    const h = c.hAlign === 'left' ? 0 : c.hAlign === 'center' ? 1 : 2;
    g.add(100, 'AcDbText', 10, x, 20, y, 30, '0.00', 40, mm(c.height * this.scale));
    g.add(1, escapeDxfText(c.text), 50, deg(turn(-c.rotation)));
    g.add(41, String(Math.round(c.scaleX * 1e6) / 1e6), 7, 'STANDARD');
    if (h !== 0) g.add(72, h, 11, x, 21, y, 31, '0.00');
    g.add(100, 'AcDbText');
  }

  command(layer: string, c: DrawCommand): void {
    switch (c.op) {
      case 'line':
        this.line({ layer, color: c.stroke.color, stroke: c.stroke }, c.x1, c.y1, c.x2, c.y2);
        return;
      case 'polyline':
        this.area(layer, c.stroke, c.closed ? c.fill : null, c.points, c.closed);
        return;
      case 'rect': {
        const x2 = c.x + c.width;
        const y2 = c.y + c.height;
        this.area(layer, c.stroke, c.fill, [c.x, c.y, x2, c.y, x2, y2, c.x, y2], true);
        return;
      }
      case 'circle':
        if (c.r === 0) return;
        if (c.fill !== null) {
          this.hatchCircle({ layer, color: c.fill, stroke: null }, c.cx, c.cy, c.r);
        }
        if (c.stroke) {
          this.circle({ layer, color: c.stroke.color, stroke: c.stroke }, c.cx, c.cy, c.r);
        }
        return;
      case 'arc': {
        if (c.r === 0 || c.sweepAngle === 0) return;
        const props = { layer, color: c.stroke.color, stroke: c.stroke };
        if (Math.abs(c.sweepAngle) >= 360_000) this.circle(props, c.cx, c.cy, c.r);
        else this.arc(props, c.cx, c.cy, c.r, c.startAngle, c.sweepAngle);
        return;
      }
      case 'text':
        this.text(layer, c);
        return;
      case 'image':
        // DXF trägt keine Bilder (ADR 0094); `countDxfOmittedImages` zählt sie für die Meldung.
        return;
    }
  }

  /** Füllung vor der Kontur. */
  private area(
    layer: string,
    stroke: ResolvedStroke | null,
    fill: string | null,
    points: readonly number[],
    closed: boolean,
  ): void {
    if (fill !== null) this.hatchPolygon({ layer, color: fill, stroke: null }, points);
    if (stroke) this.polyline({ layer, color: stroke.color, stroke }, points, closed);
  }
}

/** Layernamen bereinigen und eindeutig machen (DXF unterscheidet keine Groß-/Kleinschreibung). */
class LayerNames {
  private readonly used = new Set(['0', 'DEFPOINTS']);
  private readonly byKey = new Map<string | null, string>();
  /** Maskierte Namen in der Reihenfolge des ersten Gebrauchs. */
  readonly names: string[] = [];

  constructor(private readonly options: DxfWriteOptions) {}

  of(item: DisplayItem): string {
    const id = item.layerId;
    const known = id !== null && Object.hasOwn(this.options.layerNames, id);
    const key = known ? id : null;
    let name = this.byKey.get(key);
    if (name === undefined) {
      const wanted = known ? (this.options.layerNames[id] ?? '') : this.options.frameLayerName;
      name = this.add(wanted);
      this.byKey.set(key, name);
    }
    return name;
  }

  private add(wanted: string): string {
    const max = DxfWriteLimits.maxLayerNameLength;
    const clean = wanted.slice(0, max).replace(/[<>/\\":;?*|=,`\p{Cc}]/gu, '_') || '_';
    let candidate = clean;
    for (let n = 2; this.used.has(candidate.toUpperCase()); n++) {
      candidate = `${clean.slice(0, max - 8)}_${n}`;
    }
    this.used.add(candidate.toUpperCase());
    const escaped = escapeDxfText(candidate);
    this.names.push(escaped);
    return escaped;
  }
}

interface Ids {
  readonly blockRecordTable: string;
  readonly modelRecord: string;
  readonly paperRecord: string;
}

/** Eine Symboltabelle; `records` schreibt die Einträge mit dem Handle der Tabelle als Besitzer. */
function table(
  g: Groups,
  handles: Handles,
  name: string,
  count: number,
  records: (owner: string) => void,
  handle = handles.next(),
): void {
  g.add(0, 'TABLE', 2, name, 5, handle, 330, '0', 100, 'AcDbSymbolTable', 70, count);
  if (name === 'DIMSTYLE') g.add(100, 'AcDbDimStyleTable', 71, count);
  records(handle);
  g.add(0, 'ENDTAB');
}

function record(
  g: Groups,
  handles: Handles,
  type: string,
  subclass: string,
  owner: string,
  handle = handles.next(),
): void {
  g.add(0, type, type === 'DIMSTYLE' ? 105 : 5, handle, 330, owner);
  g.add(100, 'AcDbSymbolTableRecord', 100, subclass);
}

function tables(
  g: Groups,
  handles: Handles,
  ids: Ids,
  layers: readonly string[],
  styles: readonly LineStyle[],
  view: { x: number; y: number; width: number; height: number },
): void {
  g.add(0, 'SECTION', 2, 'TABLES');
  table(g, handles, 'VPORT', 1, (owner) => {
    record(g, handles, 'VPORT', 'AcDbViewportTableRecord', owner);
    g.add(2, '*Active', 70, 0, 10, '0.0', 20, '0.0', 11, '1.0', 21, '1.0');
    g.add(12, mm(view.x), 22, mm(view.y), 13, '0.0', 23, '0.0', 14, '1.0', 24, '1.0');
    g.add(15, '10.0', 25, '10.0', 16, '0.0', 26, '0.0', 36, '1.0', 17, '0.0', 27, '0.0');
    g.add(37, '0.0', 40, mm(view.height), 41, (view.width / view.height).toFixed(4), 42, '50.0');
    g.add(43, '0.0', 44, '0.0', 50, '0.0', 51, '0.0', 71, 0, 72, 100, 73, 1, 74, 3, 75, 0);
    g.add(76, 0, 77, 0, 78, 0);
  });
  const all: readonly LineStyle[] = [
    { name: 'ByBlock', pattern: [] },
    { name: 'ByLayer', pattern: [] },
    Continuous,
    ...styles,
  ];
  table(g, handles, 'LTYPE', all.length, (owner) => {
    for (const style of all) {
      record(g, handles, 'LTYPE', 'AcDbLinetypeTableRecord', owner);
      const total = style.pattern.reduce((sum, p) => sum + p, 0);
      g.add(2, style.name, 70, 0, 3, '', 72, 65, 73, style.pattern.length, 40, mm(total));
      style.pattern.forEach((p, i) => {
        g.add(49, mm(i % 2 === 0 ? p : -p), 74, 0);
      });
    }
  });
  table(g, handles, 'LAYER', layers.length + 1, (owner) => {
    for (const name of ['0', ...layers]) {
      record(g, handles, 'LAYER', 'AcDbLayerTableRecord', owner);
      g.add(2, name, 70, 0, 62, 7, 6, Continuous.name);
    }
  });
  table(g, handles, 'STYLE', 1, (owner) => {
    record(g, handles, 'STYLE', 'AcDbTextStyleTableRecord', owner);
    g.add(2, 'STANDARD', 70, 0, 40, '0.0', 41, '1.0', 50, '0.0', 71, 0, 42, '2.5');
    g.add(3, 'txt', 4, '');
  });
  table(g, handles, 'VIEW', 0, () => undefined);
  table(g, handles, 'UCS', 0, () => undefined);
  table(g, handles, 'APPID', 1, (owner) => {
    record(g, handles, 'APPID', 'AcDbRegAppTableRecord', owner);
    g.add(2, 'ACAD', 70, 0);
  });
  table(g, handles, 'DIMSTYLE', 1, (owner) => {
    record(g, handles, 'DIMSTYLE', 'AcDbDimStyleTableRecord', owner);
    g.add(2, 'STANDARD', 70, 0);
  });
  table(
    g,
    handles,
    'BLOCK_RECORD',
    2,
    (owner) => {
      for (const [name, handle] of [
        ['*Model_Space', ids.modelRecord],
        ['*Paper_Space', ids.paperRecord],
      ] as const) {
        record(g, handles, 'BLOCK_RECORD', 'AcDbBlockTableRecord', owner, handle);
        g.add(2, name);
      }
    },
    ids.blockRecordTable,
  );
  g.add(0, 'ENDSEC');
}

function blocks(g: Groups, handles: Handles, ids: Ids): void {
  g.add(0, 'SECTION', 2, 'BLOCKS');
  for (const [name, owner, paper] of [
    ['*Model_Space', ids.modelRecord, false],
    ['*Paper_Space', ids.paperRecord, true],
  ] as const) {
    const entity = (type: string): void => {
      g.add(0, type, 5, handles.next(), 330, owner, 100, 'AcDbEntity');
      if (paper) g.add(67, 1);
      g.add(8, '0');
    };
    entity('BLOCK');
    g.add(100, 'AcDbBlockBegin', 2, name, 70, 0, 10, '0.0', 20, '0.0', 30, '0.0', 3, name, 1, '');
    entity('ENDBLK');
    g.add(100, 'AcDbBlockEnd');
  }
  g.add(0, 'ENDSEC');
}

function objects(g: Groups, handles: Handles): void {
  const root = handles.next();
  const group = handles.next();
  g.add(0, 'SECTION', 2, 'OBJECTS');
  g.add(0, 'DICTIONARY', 5, root, 330, '0', 100, 'AcDbDictionary', 281, 1);
  g.add(3, 'ACAD_GROUP', 350, group);
  g.add(0, 'DICTIONARY', 5, group, 330, root, 100, 'AcDbDictionary', 281, 1);
  g.add(0, 'ENDSEC');
}

/** Alle Zeichen sind Windows-1252 (Syntax ist ASCII, Texte hat `escapeDxfText` maskiert). */
function encode(parts: readonly Groups[]): Uint8Array {
  const out = new ByteBuilder(256 * 1024);
  for (const part of parts) {
    for (const line of part.lines) {
      for (let i = 0; i < line.length; i++) out.byte(cp1252Byte(line.charCodeAt(i)));
      out.byte(13);
      out.byte(10);
    }
  }
  return out.toBytes();
}

function fail(reason: string, detail: string): EcadResult<Uint8Array> {
  return err(ecadError('VALIDATION_FAILED', { reason }, detail));
}

function document(page: PageDisplayList, options: DxfWriteOptions): Uint8Array {
  const { scale } = options;
  const handles = new Handles();
  const ids: Ids = {
    blockRecordTable: handles.next(),
    modelRecord: handles.next(),
    paperRecord: handles.next(),
  };
  const entities = new EntityWriter(handles, ids.modelRecord, page.sheetHeight, scale);
  const layers = new LayerNames(options);
  entities.groups.add(0, 'SECTION', 2, 'ENTITIES');
  for (const item of page.items) {
    if (item.source.type === 'sheet' || item.commands.length === 0) continue;
    const layer = layers.of(item);
    for (const command of item.commands) entities.command(layer, command);
  }
  entities.groups.add(0, 'ENDSEC');

  const width = page.sheetWidth * scale;
  const height = page.sheetHeight * scale;
  const middle = new Groups();
  middle.add(0, 'SECTION', 2, 'CLASSES', 0, 'ENDSEC');
  tables(middle, handles, ids, layers.names, [...entities.lineStyles.values()], {
    x: Math.round(width / 2),
    y: Math.round(height / 2),
    width,
    height,
  });
  blocks(middle, handles, ids);
  const tail = new Groups();
  objects(tail, handles);
  tail.add(0, 'EOF');

  const empty = entities.bounds.minX > entities.bounds.maxX;
  const b = empty ? { minX: 0, minY: 0, maxX: width, maxY: height } : entities.bounds;
  const header = new Groups();
  header.add(0, 'SECTION', 2, 'HEADER');
  header.add(9, '$ACADVER', 1, DxfVersion, 9, '$DWGCODEPAGE', 3, 'ANSI_1252');
  header.add(9, '$INSBASE', 10, '0.0', 20, '0.0', 30, '0.0');
  header.add(9, '$EXTMIN', 10, mm(b.minX), 20, mm(b.minY), 30, '0.0');
  header.add(9, '$EXTMAX', 10, mm(b.maxX), 20, mm(b.maxY), 30, '0.0');
  header.add(9, '$LIMMIN', 10, '0.0', 20, '0.0', 9, '$LIMMAX', 10, mm(width), 20, mm(height));
  header.add(9, '$INSUNITS', 70, 4, 9, '$MEASUREMENT', 70, 1, 9, '$LTSCALE', 40, '1.0');
  header.add(9, '$LWDISPLAY', 290, 1, 9, '$HANDSEED', 5, handles.seed());
  header.add(0, 'ENDSEC');

  return encode([header, middle, entities.groups, tail]);
}

/** Zahl der Bilder, die `writeDxf` bei diesen Seiten auslässt (je Vorkommen; das Blatt zählt nicht). */
export function countDxfOmittedImages(pages: readonly PageDisplayList[]): number {
  let count = 0;
  for (const page of pages) {
    for (const item of page.items) {
      if (item.source.type === 'sheet') continue;
      for (const command of item.commands) if (command.op === 'image') count++;
    }
  }
  return count;
}

export const writeDxf: WriteDxf = (page, options) => {
  const checked = validatePages([page]);
  if (!checked.ok) return checked;
  const [copy] = checked.value;
  if (!copy) return fail('noPages', 'page missing');
  const { scale, layerNames, frameLayerName } = options;
  if (!Number.isInteger(scale) || scale < 1 || scale > DxfWriteLimits.maxScale) {
    return fail('invalidScale', `scale must be an integer in [1, ${DxfWriteLimits.maxScale}]`);
  }
  if (
    typeof frameLayerName !== 'string' ||
    typeof layerNames !== 'object' ||
    (layerNames as unknown) === null ||
    Object.values(layerNames).some((n) => typeof n !== 'string')
  ) {
    return fail('invalidLayerNames', 'layer names must be strings');
  }
  return ok(document(copy, options));
};
