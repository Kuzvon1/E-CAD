/**
 * DXF-Leser (ADR 0052, Contract `ReadDxf`): ASCII-DXF → neutrale Zeichnung. Die Datei ist nicht
 * vertrauenswürdig: Mengen werden begrenzt, nichts wird rekursiv über den Dateiinhalt verfolgt, externe
 * Verweise werden nie geladen, und jeder Fehler wird zu einem Fehlerwert.
 */
import type { DxfDrawing, DxfEntity, DxfLayer, DxfWarning, LineType, ReadDxf } from '@ecad/core';
import { DxfImportLimits, ecadError, err, ok } from '@ecad/core';
import { aciColor } from './colors';
import {
  first,
  lineTypeOf,
  lineWidthOf,
  nameOf,
  num,
  parseEntity,
  type Entity,
  type ParseContext,
  type Prim,
} from './entities';
import {
  ResolveLimits,
  blockKey,
  resolve,
  type Block,
  type LayerStyle,
  type Tally,
} from './resolve';
import { DxfFailure, Scanner, fail, type Pair } from './scan';

/** Gespeicherte Elemente aus Blöcken und Zeichnung zusammen. */
const MaxStoredPrims = 500_000;
/** Verschiedene Namen in Meldungen. */
const MaxWarningNames = 50;

const Units: Readonly<Record<number, number>> = {
  1: 25.4,
  2: 304.8,
  3: 1_609_344,
  4: 1,
  5: 10,
  6: 1000,
  7: 1_000_000,
  8: 0.0000254,
  9: 0.0254,
  10: 914.4,
  11: 0.0000001,
  12: 0.000001,
  13: 0.001,
  14: 100,
  15: 10_000,
  16: 100_000,
};

/** Eigener Code (in Dateien nicht möglich): Zahl der Attribute eines Verweises. */
const AttributeCount = -5;

/** Datensätze (Gruppencode 0 mit den folgenden Paaren). */
class Records {
  private ahead: Pair | null = null;

  constructor(private readonly scanner: Scanner) {}

  pair(): Pair {
    const p = this.ahead ?? this.scanner.next();
    this.ahead = null;
    return p ?? fail('dxfUnreadable', 'file ends unexpectedly');
  }

  /** Paare bis zum nächsten Gruppencode 0. */
  body(): Pair[] {
    const pairs: Pair[] = [];
    for (;;) {
      const p = this.pair();
      if (p.code === 0) {
        this.ahead = p;
        return pairs;
      }
      if (p.code !== 999) pairs.push(p);
    }
  }

  /** Name des nächsten Datensatzes. */
  type(): string {
    let p = this.pair();
    while (p.code !== 0) p = this.pair();
    return p.value.trim().toUpperCase();
  }

  /** Ganzes Element; POLYLINE und INSERT mit Attributen reichen bis SEQEND. */
  entity(type: string): Entity {
    const pairs = this.body();
    const vertices: Pair[][] = [];
    let attributes = 0;
    if (type === 'POLYLINE' || (type === 'INSERT' && num(pairs, 66) === 1)) {
      let total = 0;
      for (;;) {
        const child = this.type();
        const body = this.body();
        if (child === 'SEQEND') break;
        if (child === 'VERTEX' && type === 'POLYLINE') {
          total += body.length;
          if (total > 2_000_000) fail('dxfTooManyEntities', 'polyline too large');
          vertices.push(body);
        } else if (child === 'ATTRIB' && type === 'INSERT') attributes++;
        else fail('dxfUnreadable', `unexpected ${child.slice(0, 40)} before SEQEND`);
      }
    }
    return {
      type,
      pairs:
        attributes > 0 ? [...pairs, { code: AttributeCount, value: String(attributes) }] : pairs,
      vertices,
    };
  }
}

interface LayerRecord {
  readonly name: string;
  color: string;
  lineWidth: number | null;
  /** Name aus der Datei; aufgelöst am Ende, weil die Linientypen später stehen dürfen. */
  lineTypeName: string;
  hidden: boolean;
}

class Reader {
  private readonly records: Records;
  private readonly context: ParseContext = { utf8: false };
  private version = '';
  private codePage = '';
  private unit = 0;
  private readonly layers = new Map<string, LayerRecord>();
  private readonly blocks = new Map<string, Block>();
  private readonly top: Prim[] = [];
  private stored = 0;
  private storedCoordinates = 0;
  private readonly skipped = new Map<string, number>();
  private paperSpace = 0;

  constructor(bytes: Uint8Array) {
    this.records = new Records(new Scanner(bytes));
  }

  read(): DxfDrawing {
    let sections = 0;
    for (;;) {
      const type = this.records.type();
      if (type === 'EOF') break;
      if (type !== 'SECTION') fail('dxfUnreadable', 'section expected');
      sections++;
      const head = this.records.pair();
      if (head.code !== 2) fail('dxfUnreadable', 'section without name');
      const name = head.value.trim().toUpperCase();
      if (name === 'HEADER') this.header();
      else if (name === 'TABLES') this.tables();
      else if (name === 'BLOCKS') this.blockSection();
      else if (name === 'ENTITIES') this.entitySection();
      else this.skipSection();
    }
    if (sections === 0) fail('dxfUnreadable', 'no sections');
    return this.build();
  }

  private header(): void {
    const values = new Map<string, string>();
    let variable = '';
    // Der HEADER ist ein einziger Datensatz hinter dem Abschnittsnamen.
    for (const p of this.records.body()) {
      if (p.code === 9) variable = p.value.trim().toUpperCase();
      else if (!values.has(variable)) values.set(variable, p.value.trim());
    }
    this.version = (values.get('$ACADVER') ?? '').slice(0, 20);
    this.codePage = (values.get('$DWGCODEPAGE') ?? '').slice(0, 40);
    this.unit = Number(values.get('$INSUNITS') ?? 0);
    this.context.utf8 =
      (/^AC\d{4}$/.test(this.version) && this.version >= 'AC1021') ||
      this.codePage.toUpperCase() === 'UTF-8';
    if (this.records.type() !== 'ENDSEC') fail('dxfUnreadable', 'header not closed');
  }

  private skipSection(): void {
    this.records.body();
    while (this.records.type() !== 'ENDSEC') this.records.body();
  }

  private tables(): void {
    this.records.body();
    for (;;) {
      const type = this.records.type();
      if (type === 'ENDSEC') return;
      const pairs = this.records.body();
      if (type !== 'LAYER') continue;
      const name = nameOf(pairs, 2, this.context);
      if (!name) continue;
      const colorIndex = num(pairs, 62, 7);
      const rgb = num(pairs, 420, -1);
      const layer = this.layer(name);
      const index = Math.abs(colorIndex);
      layer.color =
        Number.isInteger(rgb) && rgb >= 0 && rgb <= 0xffffff
          ? `#${rgb.toString(16).padStart(6, '0')}`
          : aciColor(Number.isInteger(index) && index <= 255 ? index : 7);
      layer.lineWidth = lineWidthOf(num(pairs, 370, -3));
      layer.lineTypeName = nameOf(pairs, 6, this.context);
      layer.hidden = colorIndex < 0 || (num(pairs, 70) & 1) === 1;
    }
  }

  private layer(name: string): LayerRecord {
    const key = name.toUpperCase();
    let layer = this.layers.get(key);
    if (!layer) {
      if (this.layers.size >= DxfImportLimits.maxLayers) {
        fail('dxfTooLarge', `more than ${DxfImportLimits.maxLayers} layers`);
      }
      layer = { name, color: '#000000', lineWidth: null, lineTypeName: '', hidden: false };
      this.layers.set(key, layer);
    }
    return layer;
  }

  private skip(type: string, count = 1): void {
    let name = type.replace(/[^A-Z0-9_]/g, '').slice(0, 40) || 'UNKNOWN';
    if (!this.skipped.has(name) && this.skipped.size >= MaxWarningNames) name = 'OTHER';
    this.skipped.set(name, (this.skipped.get(name) ?? 0) + count);
  }

  /** Gelesenes Element in `target` übernehmen. */
  private take(entity: Entity, target: Prim[]): void {
    const attributes = first(entity.pairs, AttributeCount);
    if (attributes !== null) this.skip('ATTRIB', Number(attributes));
    // Gruppe 60: unsichtbar
    const prims = num(entity.pairs, 60) === 1 ? null : parseEntity(entity, this.context);
    if (!prims) {
      this.skip(entity.type);
      return;
    }
    this.stored += prims.length;
    if (this.stored > MaxStoredPrims) {
      fail('dxfTooManyEntities', `more than ${MaxStoredPrims} stored elements`);
    }
    for (const p of prims) {
      // Schon beim Lesen begrenzen: Splines und Randbögen erzeugen aus wenigen Paaren viele Punkte.
      if (p.kind === 'polyline') this.storedCoordinates += p.points.length;
      target.push(p);
    }
    if (this.storedCoordinates > ResolveLimits.maxCoordinates) {
      fail('dxfTooManyEntities', 'too many polyline points');
    }
  }

  private blockSection(): void {
    this.records.body();
    for (;;) {
      const type = this.records.type();
      if (type === 'ENDSEC') return;
      if (type !== 'BLOCK') fail('dxfUnreadable', 'block expected');
      const pairs = this.records.body();
      const name = nameOf(pairs, 2, this.context);
      // Modell- und Papierbereich stehen in ENTITIES; externe Verweise (4, 8, 16) werden nie geladen.
      const ignored =
        /^[*$](MODEL|PAPER)_SPACE/i.test(name) || (num(pairs, 70) & (4 | 8 | 16)) !== 0;
      const block: Block = { baseX: num(pairs, 10), baseY: num(pairs, 20), prims: [] };
      for (;;) {
        const child = this.records.type();
        if (child === 'ENDBLK') break;
        if (child === 'ENDSEC' || child === 'EOF') fail('dxfUnreadable', 'block not closed');
        if (ignored) this.records.body();
        else this.take(this.records.entity(child), block.prims);
      }
      this.records.body();
      if (!ignored && name) this.blocks.set(blockKey(name), block);
    }
  }

  private entitySection(): void {
    this.records.body();
    for (;;) {
      const type = this.records.type();
      if (type === 'ENDSEC') return;
      if (type === 'EOF' || type === 'SECTION') fail('dxfUnreadable', 'section not closed');
      const entity = this.records.entity(type);
      if (num(entity.pairs, 67) === 1) this.paperSpace++;
      else this.take(entity, this.top);
    }
  }

  private build(): DxfDrawing {
    const tally: Tally = { invalid: 0, approximated: 0, flattened: 0, skippedBlocks: new Set() };
    const styles = new Map<string, LayerStyle>();
    const counts = new Map<string, number>();
    const layerOf = (name: string): LayerStyle => {
      const key = name.toUpperCase();
      let style = styles.get(key);
      if (!style) {
        const layer = this.layer(name);
        const lineType: LineType = lineTypeOf(layer.lineTypeName);
        style = { name: layer.name, color: layer.color, lineWidth: layer.lineWidth, lineType };
        styles.set(key, style);
      }
      return style;
    };
    const entities = resolve(this.top, this.blocks, layerOf, tally);
    for (const e of entities) counts.set(e.layer, (counts.get(e.layer) ?? 0) + 1);
    const layers: DxfLayer[] = [...this.layers.values()].map((l) => ({
      name: l.name,
      color: l.color,
      lineWidth: l.lineWidth,
      lineType: lineTypeOf(l.lineTypeName),
      hidden: l.hidden,
      entityCount: counts.get(l.name) ?? 0,
    }));
    return {
      version: this.version,
      millimetersPerUnit: Units[this.unit] ?? null,
      layers,
      entities,
      bounds: boundsOf(entities),
      warnings: this.warnings(tally),
    };
  }

  private warnings(tally: Tally): DxfWarning[] {
    const result: DxfWarning[] = [];
    for (const [type, count] of [...this.skipped].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      result.push({ code: 'entitySkipped', params: { type, count } });
    }
    const counted = (code: DxfWarning['code'], count: number): void => {
      if (count > 0) result.push({ code, params: { count } });
    };
    counted('curveApproximated', tally.approximated);
    counted('invalidGeometry', tally.invalid);
    for (const name of [...tally.skippedBlocks].sort().slice(0, MaxWarningNames)) {
      result.push({ code: 'blockSkipped', params: { name } });
    }
    const page = this.codePage.toUpperCase();
    if (!this.context.utf8 && !['', 'ANSI_1252', 'ASCII', 'US-ASCII'].includes(page)) {
      result.push({ code: 'unknownCodePage', params: { codePage: this.codePage } });
    }
    counted('flattened', tally.flattened);
    counted('paperSpaceSkipped', this.paperSpace);
    return result;
  }
}

function boundsOf(entities: readonly DxfEntity[]): DxfDrawing['bounds'] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (const e of entities) {
    switch (e.kind) {
      case 'line':
        add(e.x1, e.y1);
        add(e.x2, e.y2);
        break;
      case 'polyline':
        for (let i = 0; i < e.points.length; i += 2) add(e.points[i] ?? 0, e.points[i + 1] ?? 0);
        break;
      case 'circle':
        add(e.cx - e.r, e.cy - e.r);
        add(e.cx + e.r, e.cy + e.r);
        break;
      case 'arc': {
        const at = (degrees: number): void => {
          const r = (degrees * Math.PI) / 180;
          add(e.cx + e.r * Math.cos(r), e.cy + e.r * Math.sin(r));
        };
        at(e.startAngle);
        at(e.startAngle + e.sweep);
        for (let q = 0; q < 720; q += 90) {
          if (q > e.startAngle && q < e.startAngle + e.sweep) at(q);
        }
        break;
      }
      case 'text':
        add(e.x, e.y);
        break;
    }
  }
  return minX > maxX ? null : { minX, minY, maxX, maxY };
}

const startsWith = (bytes: Uint8Array, text: string): boolean => {
  for (let i = 0; i < text.length; i++) if (bytes[i] !== text.charCodeAt(i)) return false;
  return true;
};

export const readDxf: ReadDxf = (bytes: Uint8Array) => {
  try {
    if (bytes.length > DxfImportLimits.maxFileBytes) {
      fail('dxfTooLarge', `file has more than ${DxfImportLimits.maxFileBytes} bytes`);
    }
    if (startsWith(bytes, 'AutoCAD Binary DXF')) fail('dxfBinary', 'binary DXF is not supported');
    if (startsWith(bytes, 'AC10') || startsWith(bytes, 'AC1.') || startsWith(bytes, 'MC0.')) {
      fail('dxfDwg', 'DWG files are not supported');
    }
    return ok(new Reader(bytes).read());
  } catch (e) {
    const reason = e instanceof DxfFailure ? e.reason : 'dxfUnreadable';
    const detail = e instanceof Error ? e.message.slice(0, 300) : 'unknown error';
    return err(ecadError('VALIDATION_FAILED', { reason }, detail));
  }
};
