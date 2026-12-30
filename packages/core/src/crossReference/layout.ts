import type { DocumentState } from '../contracts/commands';
import type {
  ContactMirror,
  PathColumn,
  ContactMirrorEntry,
  CrossReferenceHitRegion,
  CrossReferenceLayout,
  CrossReferenceTarget,
  FreeContactMirrorEntry,
  HitTestCrossReference,
  LayoutCrossReferences,
} from '../contracts/crossReference';
import {
  CrossReferenceLayoutConstants,
  CrossReferencePlacementKeys,
} from '../contracts/crossReference';
import type { SymbolInstanceObject } from '../contracts/device';
import type { EntityId, Page, TextHAlign, TextVAlign } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import type { ResolvedSymbolText } from '../contracts/editing';
import type { Box, Point } from '../contracts/geometry';
import type { TextMetricsProvider } from '../contracts/query';
import type { SymbolGraphic, SymbolTextSlot } from '../contracts/symbol';
import type { ConnectorObject } from '../contracts/wiring';
import { rotateVector } from '../geometry/angle';
import { boxContainsPoint, boxExpand, boxUnion } from '../geometry/box';
import { computePageFrameLayout } from '../rules/pagePaths';
import { layoutSymbolInstance } from '../symbols/layout';
import { transformSymbolText } from '../symbols/transform';
import { layoutText } from '../text/layout';
import { layoutConnector } from '../wiring/layout';

const C = CrossReferenceLayoutConstants;

/** Abstand der Spiegeltexte zur Mittellinie (1 mm). */
export const MirrorTextPadding = 100;

/** Andeutung weiterer Ziele über `maxTargetsPerText`. */
export const OverflowText = '…';

const outward = (b: Box): Box => ({
  minX: Math.floor(b.minX),
  minY: Math.floor(b.minY),
  maxX: Math.ceil(b.maxX),
  maxY: Math.ceil(b.maxY),
});

const round = (v: number): number => Math.round(v) + 0;

interface Line {
  readonly content: string;
  readonly target: CrossReferenceTarget | null;
}

interface Pose {
  readonly position: Point;
  readonly height: number;
  readonly rotation: number;
  readonly hAlign: TextHAlign;
  readonly vAlign: TextVAlign;
}

class Builder {
  readonly texts: ResolvedSymbolText[] = [];
  readonly graphics: SymbolGraphic[] = [];
  readonly hitRegions: CrossReferenceHitRegion[] = [];
  private bounds: Box | null = null;

  constructor(private readonly metrics: TextMetricsProvider) {}

  private extend(b: Box): void {
    this.bounds = this.bounds === null ? b : boxUnion(this.bounds, b);
  }

  text(key: string, content: string, pose: Pose, target: CrossReferenceTarget | null): void {
    const t: ResolvedSymbolText = {
      role: 'static',
      key,
      content,
      position: { x: round(pose.position.x), y: round(pose.position.y) },
      height: pose.height,
      rotation: pose.rotation,
      hAlign: pose.hAlign,
      vAlign: pose.vAlign,
      layer: 'instance',
    };
    this.texts.push(t);
    const box = outward(layoutText({ ...t, font: 'standard' }, this.metrics).bounds);
    this.extend(box);
    if (target !== null) this.hitRegions.push({ box, target });
  }

  /** Mehrere Zeilen untereinander (`lineSpacing`), Block nach `vAlign` am Einfügepunkt ausgerichtet. */
  block(key: string, lines: readonly Line[], pose: Pose): void {
    const n = lines.length;
    const f = pose.vAlign === 'middle' ? 0.5 : pose.vAlign === 'bottom' ? 1 : 0;
    lines.forEach((l, i) => {
      const v = rotateVector(0, (i - f * (n - 1)) * C.lineSpacing, pose.rotation);
      this.text(
        key,
        l.content,
        { ...pose, position: { x: pose.position.x + v.x, y: pose.position.y + v.y } },
        l.target,
      );
    });
  }

  line(x1: number, y1: number, x2: number, y2: number): void {
    const half = C.mirrorLineWidth / 2;
    this.graphics.push({
      kind: 'line',
      start: { x: round(x1), y: round(y1) },
      end: { x: round(x2), y: round(y2) },
      stroke: { width: C.mirrorLineWidth, lineType: null },
    });
    this.extend(
      outward({
        minX: Math.min(x1, x2) - half,
        minY: Math.min(y1, y2) - half,
        maxX: Math.max(x1, x2) + half,
        maxY: Math.max(y1, y2) + half,
      }),
    );
  }

  build(objectId: EntityId): CrossReferenceLayout | null {
    if (this.bounds === null) return null;
    return {
      objectId,
      texts: this.texts,
      graphics: this.graphics,
      hitRegions: this.hitRegions,
      bounds: this.bounds,
    };
  }
}

function targetLines(targets: readonly CrossReferenceTarget[], overflow: number): Line[] {
  const lines: Line[] = targets.map((t) => ({ content: t.text, target: t }));
  if (overflow > 0) lines.push({ content: OverflowText, target: null });
  return lines;
}

/** Text eines Spiegeleintrags, z. B. `13 14 /5.3` (ohne Bezeichnungen nur `/5.3`). */
export function contactMirrorEntryText(entry: ContactMirrorEntry): string {
  return [...entry.connectionNames, entry.target.text].join(' ');
}

/** Steht im Spiegel anstelle der Seitenangabe eines freien Kontakts. */
export const FreeContactText = '–';

/** Text eines freien Kontakts, z. B. `33 34 –` (ADR 0091). */
export function freeContactMirrorEntryText(entry: FreeContactMirrorEntry): string {
  return [...entry.connectionNames, FreeContactText].join(' ');
}

/**
 * Spaltenbreite des Kontaktspiegels: `mirrorColumnWidth` als Mindestbreite, breiter, wenn der längste
 * Eintrag samt Abstand zur Mittellinie nicht hineinpasst (z. B. `13 14 =A2+S2/12.10`).
 */
export function contactMirrorColumnWidth(
  mirror: ContactMirror,
  metrics: TextMetricsProvider,
): number {
  let widest = 0;
  const measure = (text: string): void => {
    widest = Math.max(widest, metrics.measureLine(text, C.textHeight, 'standard'));
  };
  for (const list of [mirror.main.no, mirror.main.nc, mirror.auxiliary.no, mirror.auxiliary.nc]) {
    for (const e of list) measure(contactMirrorEntryText(e));
  }
  for (const e of mirror.free ?? []) measure(freeContactMirrorEntryText(e));
  return Math.max(C.mirrorColumnWidth, Math.ceil(widest + 2 * MirrorTextPadding));
}

/** Stabile Aufteilung einer Spiegelspalte: Wechslerteile vor den übrigen Kontakten. */
function changeoversFirst(entries: readonly ContactMirrorEntry[]): ContactMirrorEntry[] {
  return [...entries.filter((e) => e.changeover), ...entries.filter((e) => !e.changeover)];
}

/** Zeile einer Spiegelspalte; freie Kontakte haben kein Ziel und damit keinen Klickbereich. */
interface MirrorRow {
  readonly row: number;
  readonly text: string;
  readonly target: CrossReferenceTarget | null;
}

/**
 * Zeilen eines Blocks. Gezeichnete Kontakte: Wechsler zuerst, damit Schließer- und Öffnerteil in derselben Zeile stehen
 * (IEC 61082, M4 Review S1); die übrigen behalten ihre Reihenfolge. Freie Kontakte (ADR 0091) folgen je Spalte, freie
 * Wechsler zuletzt ab der ersten Zeile, die in beiden Spalten leer ist.
 */
function mirrorRows(
  drawn: ContactMirror['main'],
  free: readonly FreeContactMirrorEntry[],
): { readonly no: MirrorRow[]; readonly nc: MirrorRow[]; readonly count: number } {
  const column = (
    entries: readonly ContactMirrorEntry[],
    kind: FreeContactMirrorEntry['kind'],
  ): MirrorRow[] => {
    const rows: MirrorRow[] = changeoversFirst(entries).map((e, row) => ({
      row,
      text: contactMirrorEntryText(e),
      target: e.target,
    }));
    for (const e of free) {
      if (e.kind !== kind || e.changeover) continue;
      rows.push({ row: rows.length, text: freeContactMirrorEntryText(e), target: null });
    }
    return rows;
  };
  const no = column(drawn.no, 'NO');
  const nc = column(drawn.nc, 'NC');
  const start = Math.max(no.length, nc.length);
  let count = start;
  for (const [rows, kind] of [
    [no, 'NO'],
    [nc, 'NC'],
  ] as const) {
    let row = start;
    for (const e of free) {
      if (e.kind !== kind || !e.changeover) continue;
      rows.push({ row: row++, text: freeContactMirrorEntryText(e), target: null });
    }
    count = Math.max(count, row);
  }
  return { no, nc, count };
}

/**
 * Kontaktspiegel (ADR 0027): waagerechte Kopflinie über beide Spalten, Mittellinie auf `centerX`,
 * Schließer links (rechtsbündig an der Mittellinie), Öffner rechts (linksbündig), Block Hauptkontakte
 * oben, darunter durch eine waagerechte Linie getrennt die Hilfskontakte.
 */
function layoutMirror(
  b: Builder,
  mirror: ContactMirror,
  centerX: number,
  top: number,
  metrics: TextMetricsProvider,
): void {
  const width = contactMirrorColumnWidth(mirror, metrics);
  const free = mirror.free ?? [];
  const blocks = (['main', 'auxiliary'] as const)
    .map((circuit) =>
      mirrorRows(
        mirror[circuit],
        free.filter((e) => e.circuit === circuit),
      ),
    )
    .filter((x) => x.count > 0);
  let y = top;
  b.line(centerX - width, top, centerX + width, top);
  blocks.forEach((block, i) => {
    if (i > 0) b.line(centerX - width, y, centerX + width, y);
    const column = (rows: readonly MirrorRow[], x: number, hAlign: TextHAlign): void => {
      for (const r of rows) {
        b.text(
          CrossReferencePlacementKeys.contactMirror,
          r.text,
          {
            position: { x, y: y + (r.row + 0.5) * C.lineSpacing },
            height: C.textHeight,
            rotation: 0,
            hAlign,
            vAlign: 'middle',
          },
          r.target,
        );
      }
    };
    column(block.no, centerX - MirrorTextPadding, 'right');
    column(block.nc, centerX + MirrorTextPadding, 'left');
    y += block.count * C.lineSpacing;
  });
  b.line(centerX, top, centerX, y);
}

/** Schlüssel der Querverweis-Platzierung einer Instanz und der zugehörige Platzhalter (falls vorhanden). */
export function crossReferenceTextSlot(
  state: DocumentState,
  instance: Pick<SymbolInstanceObject, 'symbolId'>,
): { readonly key: string; readonly slot: SymbolTextSlot | null } {
  const def = state.projectSymbols.get(instance.symbolId)?.definition;
  const slot = def?.textSlots.find((s) => s.source === 'crossReference') ?? null;
  return { key: slot?.key ?? CrossReferencePlacementKeys.text, slot };
}

function layoutSymbol(
  state: DocumentState,
  b: Builder,
  o: SymbolInstanceObject,
  targets: readonly CrossReferenceTarget[],
  overflow: number,
  mirror: ContactMirror | null,
  metrics: TextMetricsProvider,
): void {
  const symbol = state.projectSymbols.get(o.symbolId);
  if (symbol === undefined) return;
  const gb = layoutSymbolInstance(o, symbol, {}, metrics).graphicBounds;
  const lines = targetLines(targets, overflow);
  const { key, slot } = crossReferenceTextSlot(state, o);
  const placed = o.textPlacements[key];
  if (lines.length > 0 && placed?.visible !== false) {
    const offset = placed?.offset ?? { x: 0, y: 0 };
    let pose: Pose;
    if (slot !== null) {
      const p = transformSymbolText(slot, o);
      pose = { ...p, height: slot.height };
    } else if (o.rotation === 90_000 || o.rotation === 270_000) {
      pose = {
        position: { x: o.position.x, y: gb.maxY + C.textGap },
        height: C.textHeight,
        rotation: 0,
        hAlign: 'center',
        vAlign: 'top',
      };
    } else {
      pose = {
        position: { x: gb.maxX + C.textGap, y: o.position.y },
        height: C.textHeight,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'middle',
      };
    }
    b.block(CrossReferencePlacementKeys.text, lines, {
      ...pose,
      position: { x: pose.position.x + offset.x, y: pose.position.y + offset.y },
    });
  }
  const mirrorPlaced = o.textPlacements[CrossReferencePlacementKeys.contactMirror];
  if (mirror !== null && mirrorPlaced?.visible !== false) {
    const offset = mirrorPlaced?.offset ?? { x: 0, y: 0 };
    layoutMirror(b, mirror, o.position.x + offset.x, gb.maxY + C.mirrorGap + offset.y, metrics);
  }
}

function layoutConnectorReferences(
  state: DocumentState,
  b: Builder,
  o: ConnectorObject,
  targets: readonly CrossReferenceTarget[],
  overflow: number,
  columns: readonly PathColumn[],
  rows: VerticalExtent | null,
  metrics: TextMetricsProvider,
): void {
  const lines = targetLines(targets, overflow);
  if (lines.length === 0) return;
  const cl = layoutConnector(state, o, metrics);
  const label = cl.texts[0];
  // Bezug: Beschriftung, sonst Grafik. Querverweis steht dahinter in Pfeilrichtung.
  const ref: Box =
    label === undefined
      ? cl.bounds
      : outward(layoutText({ ...label, font: 'standard' }, metrics).bounds);
  const cx = (ref.minX + ref.maxX) / 2;
  const cy = (ref.minY + ref.maxY) / 2;
  const base = { height: C.textHeight, rotation: 0 };
  let pose: Pose;
  switch (o.direction) {
    case 'down':
      pose = {
        ...base,
        position: { x: cx, y: ref.minY - C.textGap },
        hAlign: 'center',
        vAlign: 'bottom',
      };
      break;
    case 'up':
      pose = {
        ...base,
        position: { x: cx, y: ref.maxY + C.textGap },
        hAlign: 'center',
        vAlign: 'top',
      };
      break;
    case 'right':
      pose = {
        ...base,
        position: { x: ref.minX - C.textGap, y: cy },
        hAlign: 'right',
        vAlign: 'middle',
      };
      break;
    case 'left':
      pose = {
        ...base,
        position: { x: ref.maxX + C.textGap, y: cy },
        hAlign: 'left',
        vAlign: 'middle',
      };
      break;
  }
  // Waagerechte Verbinder am Seitenrand: ragte der Querverweis hinter der Beschriftung aus dem
  // Zeichenbereich (Pfadeinteilung der Seite), steht er unter der Beschriftung, bündig an ihrer äußeren
  // Kante (zum Rand hin) – nie weiter außen als die Beschriftung selbst (QA M4 T8).
  const first = columns[0];
  const last = columns[columns.length - 1];
  if ((o.direction === 'right' || o.direction === 'left') && first && last) {
    const width = Math.max(
      ...lines.map((l) => metrics.measureLine(l.content, C.textHeight, 'standard')),
    );
    const outside =
      o.direction === 'right'
        ? pose.position.x - width < first.start
        : pose.position.x + width > last.end;
    if (outside) {
      pose = {
        ...base,
        position: { x: o.direction === 'right' ? ref.minX : ref.maxX, y: ref.maxY + C.textGap },
        hAlign: o.direction === 'right' ? 'left' : 'right',
        vAlign: 'top',
      };
    }
  }
  // Senkrechte Verbinder am oberen/unteren Rand (Review M4 N11): ragte der Querverweis über bzw. unter
  // der Beschriftung aus dem Zeichenbereich (Zeilen der Feldeinteilung bzw. innerer Rahmen), steht er neben
  // der Beschriftung, bündig an ihrer äußeren Kante (zum Rand hin) – rechts, sonst links, wenn er rechts aus
  // dem Zeichenbereich ragte.
  if ((o.direction === 'down' || o.direction === 'up') && rows !== null) {
    const height = (lines.length - 1) * C.lineSpacing + C.textHeight;
    const outside =
      o.direction === 'down'
        ? pose.position.y - height < rows.start
        : pose.position.y + height > rows.end;
    if (outside) {
      const width = Math.max(
        ...lines.map((l) => metrics.measureLine(l.content, C.textHeight, 'standard')),
      );
      const right = last === undefined || ref.maxX + C.textGap + width <= last.end;
      pose = {
        ...base,
        position: {
          x: right ? ref.maxX + C.textGap : ref.minX - C.textGap,
          y: o.direction === 'down' ? ref.minY : ref.maxY,
        },
        hAlign: right ? 'left' : 'right',
        vAlign: o.direction === 'down' ? 'top' : 'bottom',
      };
    }
  }
  b.block(CrossReferencePlacementKeys.text, lines, pose);
}

/** Senkrechte Ausdehnung des Zeichenbereichs einer Seite. */
interface VerticalExtent {
  readonly start: number;
  readonly end: number;
}

const verticalExtents = new WeakMap<
  Page,
  {
    readonly templates: DocumentState['titleBlockTemplates'];
    readonly extent: VerticalExtent | null;
  }
>();

/** Zeichenbereich senkrecht: Zeilen der Feldeinteilung, sonst innerer Rahmen; `null` ohne Rahmen. */
function verticalExtentOf(state: DocumentState, pageId: EntityId): VerticalExtent | null {
  const page = state.pages.get(pageId);
  if (page === undefined) return null;
  const known = verticalExtents.get(page);
  if (known?.templates === state.titleBlockTemplates) return known.extent;
  const frame = computePageFrameLayout(state, pageId);
  const rows = frame?.zones?.rows;
  const first = rows?.[0];
  const last = rows?.[rows.length - 1];
  const extent: VerticalExtent | null =
    frame === null
      ? null
      : first !== undefined && last !== undefined
        ? { start: first.start, end: last.end }
        : { start: frame.inner.y, end: frame.inner.y + frame.inner.height };
  verticalExtents.set(page, { templates: state.titleBlockTemplates, extent });
  return extent;
}

/**
 * Layout der Querverweise eines Objekts (Contract `LayoutCrossReferences`). Eine Stelle für Zeichnen,
 * Hüllkörper und Hit-Test. Ganzzahlige Hüllkörper; Texte auf Layer `instance` (render zeichnet sie auf
 * dem Layer `crossReferences`).
 */
export const layoutCrossReferences: LayoutCrossReferences = (state, model, objectId, metrics) => {
  const refs = model.getObjectReferences(objectId);
  if (refs === null) return null;
  const o = state.pageObjects.get(objectId);
  if (o === undefined) return null;
  const b = new Builder(metrics);
  if (o.kind === 'symbol') {
    layoutSymbol(state, b, o, refs.targets, refs.overflow, refs.contactMirror, metrics);
  } else if (o.kind === 'continuation' || o.kind === 'potentialConnector') {
    layoutConnectorReferences(
      state,
      b,
      o,
      refs.targets,
      refs.overflow,
      model.pathLayouts.get(o.pageId)?.columns ?? [],
      verticalExtentOf(state, o.pageId),
      metrics,
    );
  }
  return b.build(objectId);
};

/** Ziel unter einem Punkt (Contract `HitTestCrossReference`). Zuletzt gezeichnetes Objekt gewinnt. */
export const hitTestCrossReference: HitTestCrossReference = (
  state,
  model,
  pageId,
  point,
  tolerance,
  metrics,
) => {
  if (state.layers.get(BuiltinIds.layers.crossReferences)?.visible !== true) return null;
  const ids = state.getPageObjectIds(pageId);
  for (let i = ids.length - 1; i >= 0; i--) {
    const id = ids[i];
    if (id === undefined || model.getObjectReferences(id) === null) continue;
    const o = state.pageObjects.get(id);
    if (o === undefined || state.layers.get(o.layerId)?.visible === false) continue;
    const layout = layoutCrossReferences(state, model, id, metrics);
    if (layout === null || !boxContainsPoint(boxExpand(layout.bounds, tolerance), point)) continue;
    for (let r = layout.hitRegions.length - 1; r >= 0; r--) {
      const region = layout.hitRegions[r];
      if (region !== undefined && boxContainsPoint(boxExpand(region.box, tolerance), point)) {
        return region.target;
      }
    }
  }
  return null;
};
