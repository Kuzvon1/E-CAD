import type { EntityChange } from '../contracts/changes';
import { ChangeSetLimits } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import {
  LayerLimits,
  PageFormats,
  PageObjectLimits,
  type Color,
  type EntityId,
  type Layer,
  type PageObject,
  type StrokeStyle,
} from '../contracts/document';
import type {
  CreateDxfImportCommand,
  DxfDrawing,
  DxfEntity,
  DxfImportOptions,
  DxfImportPlan,
  DxfImportProblem,
  DxfLayer,
  PlanDxfImport,
} from '../contracts/dxf';
import { CoordLimits, type Box, type Point } from '../contracts/geometry';
import { fail } from '../commands/helpers';
import { boxUnion } from '../geometry/index';
import { getObjectBounds } from '../model/bounds';
import { ValidationFailure } from '../model/primitives';
import { checkPageObject } from '../model/validate';
import { err, ok } from '../result';
import { approximateTextMetrics } from '../text/metrics';

/**
 * Übernahme einer DXF-Zeichnung als Grafik (ADR 0052): nie Leitungen oder Symbole. Vorschau und Befehl laufen
 * durch dieselbe Funktion (`analyse`).
 */

type Objects = PageObject extends infer O
  ? O extends PageObject
    ? Omit<O, 'id' | 'pageId' | 'layerId' | 'z'>
    : never
  : never;

interface Draft {
  readonly object: Objects;
  /** Gefüllte Flächen liegen unter den Linien. */
  readonly filled: boolean;
}

interface Analysis {
  readonly plan: DxfImportPlan;
  readonly changes: EntityChange[];
}

const FullCircle = 360_000;

const mod = (angle: number): number => ((angle % FullCircle) + FullCircle) % FullCircle;

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

const widthOf = (v: number | null): number | null =>
  v === null ? null : clamp(Math.round(v), 1, PageObjectLimits.maxLineWidth);

const lower = (c: Color): Color => c.toLowerCase();

function validOptions(options: DxfImportOptions): boolean {
  const positive = (v: number): boolean => Number.isFinite(v) && v > 0;
  const coord = (v: number): boolean =>
    Number.isSafeInteger(v) && v >= CoordLimits.min && v <= CoordLimits.max;
  return (
    positive(options.millimetersPerUnit) &&
    positive(options.scaleDenominator) &&
    coord(options.position.x) &&
    coord(options.position.y)
  );
}

/** Ohne Steuerzeichen, halbe Ersatzpaare und U+FFFE/U+FFFF; `keep` nennt erlaubte Steuerzeichen. */
const printable = (value: string, keep = ''): string =>
  value.replace(/[\p{Cc}\p{Cs}\ufffe\uffff]/gu, (c) => (keep.includes(c) ? c : ''));

/** Kürzt, ohne ein Ersatzpaar zu zerschneiden. */
const clip = (value: string, max: number): string =>
  value.slice(0, max).replace(/[\ud800-\udbff]$/, '');

/** Linke obere Ecke der Zeichnung (Zeichnungseinheiten, y nach oben). */
function anchorOf(drawing: DxfDrawing): { readonly minX: number; readonly maxY: number } {
  if (drawing.bounds !== null) return drawing.bounds;
  let minX = Infinity;
  let maxY = -Infinity;
  const take = (x: number, y: number): void => {
    minX = Math.min(minX, x);
    maxY = Math.max(maxY, y);
  };
  for (const e of drawing.entities) {
    if (e.kind === 'line') {
      take(e.x1, e.y1);
      take(e.x2, e.y2);
    } else if (e.kind === 'polyline') {
      for (let i = 0; i + 1 < e.points.length; i += 2) take(e.points[i] ?? 0, e.points[i + 1] ?? 0);
    } else if (e.kind === 'text') take(e.x, e.y);
    else take(e.cx - e.r, e.cy + e.r);
  }
  return Number.isFinite(minX) ? { minX, maxY } : { minX: 0, maxY: 0 };
}

/** Rechteck, wenn die vier Ecken ein achsparalleles Viereck mit Fläche bilden, sonst `null`. */
function rectangleOf(p: readonly Point[]): { origin: Point; width: number; height: number } | null {
  const [a, b, c, d] = p;
  if (p.length !== 4 || a === undefined || b === undefined || c === undefined || d === undefined) {
    return null;
  }
  const verticalFirst = a.x === b.x && b.y === c.y && c.x === d.x && d.y === a.y;
  const horizontalFirst = a.y === b.y && b.x === c.x && c.y === d.y && d.x === a.x;
  if (!verticalFirst && !horizontalFirst) return null;
  const width = Math.abs(c.x - a.x);
  const height = Math.abs(c.y - a.y);
  if (width === 0 || height === 0) return null;
  return { origin: { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y) }, width, height };
}

/** Teilt einen zu langen Linienzug; benachbarte Stücke teilen sich einen Punkt. */
function split(points: readonly Point[]): Point[][] {
  const max = PageObjectLimits.maxPolylinePoints;
  const out: Point[][] = [];
  for (let i = 0; i < points.length - 1; i += max - 1) out.push(points.slice(i, i + max));
  return out;
}

/** Objekte eines Elements. Leer = nach dem Runden verschwunden. */
function draftsOf(
  e: DxfEntity,
  dxfLayer: Pick<DxfLayer, 'color' | 'lineWidth' | 'lineType'>,
  resolved: boolean,
  point: (x: number, y: number) => Point,
  factor: number,
): Draft[] {
  const effective = lower(e.color ?? dxfLayer.color);
  const own = e.color === null ? null : lower(e.color);
  // `resolved` (ein Zielayer): Eigenschaften des DXF-Layers ans Objekt schreiben, sonst „vom Layer“.
  const stroke: StrokeStyle = resolved
    ? {
        color: effective,
        width: widthOf(e.lineWidth ?? dxfLayer.lineWidth),
        lineType: e.lineType ?? dxfLayer.lineType,
      }
    : { color: own, width: widthOf(e.lineWidth), lineType: e.lineType };
  /** Fläche ohne eigene Kontur: haarfeine Kontur in der Füllfarbe. */
  const hairline: StrokeStyle = { color: effective, width: 1, lineType: 'solid' };

  switch (e.kind) {
    case 'line': {
      const start = point(e.x1, e.y1);
      const end = point(e.x2, e.y2);
      if (start.x === end.x && start.y === end.y) return [];
      return [{ object: { kind: 'line', start, end, stroke }, filled: false }];
    }
    case 'polyline': {
      const points: Point[] = [];
      for (let i = 0; i + 1 < e.points.length; i += 2) {
        const p = point(e.points[i] ?? 0, e.points[i + 1] ?? 0);
        const last = points[points.length - 1];
        if (last?.x !== p.x || last.y !== p.y) points.push(p);
      }
      // Eine Füllung schließt den Zug. Weniger als drei Ecken haben keine Fläche.
      let closed = e.closed || e.filled;
      const first = points[0];
      const last = points[points.length - 1];
      if (closed && points.length > 1 && first?.x === last?.x && first?.y === last?.y) {
        points.pop();
      }
      if (points.length < 2) return [];
      const fill = e.filled && points.length >= 3 ? effective : null;
      if (fill === null && !e.outlined) return [];
      const line = e.outlined ? stroke : hairline;
      const rect = closed ? rectangleOf(points) : null;
      if (rect !== null) {
        return [
          { object: { kind: 'rectangle', ...rect, stroke: line, fill }, filled: fill !== null },
        ];
      }
      const polyline = (
        pts: readonly Point[],
        isClosed: boolean,
        color: Color | null,
        contour: StrokeStyle,
      ): Draft => ({
        object: { kind: 'polyline', points: pts, closed: isClosed, stroke: contour, fill: color },
        filled: color !== null,
      });
      if (points.length <= PageObjectLimits.maxPolylinePoints) {
        return [polyline(points, closed, fill, line)];
      }
      const out: Draft[] = [];
      if (fill !== null) {
        // Eine Fläche lässt sich nicht teilen: ausgedünnt füllen, die Kontur bleibt exakt.
        const step = Math.ceil(points.length / PageObjectLimits.maxPolylinePoints);
        const thinned = points.filter((_, i) => i % step === 0);
        out.push(polyline(thinned, true, fill, hairline));
      }
      if (e.outlined) {
        if (closed && first) points.push(first);
        closed = false;
        for (const part of split(points)) out.push(polyline(part, closed, null, stroke));
      }
      return out;
    }
    case 'circle': {
      const radius = Math.round(e.r * factor);
      if (radius <= 0) return [];
      const fill = e.filled ? effective : null;
      if (fill === null && !e.outlined) return [];
      return [
        {
          object: {
            kind: 'circle',
            center: point(e.cx, e.cy),
            radius,
            stroke: e.outlined ? stroke : hairline,
            fill,
          },
          filled: fill !== null,
        },
      ];
    }
    case 'arc': {
      const radius = Math.round(e.r * factor);
      const sweepAngle = Math.round(e.sweep * 1000);
      if (radius <= 0 || sweepAngle <= 0) return [];
      const center = point(e.cx, e.cy);
      if (sweepAngle >= FullCircle) {
        return [{ object: { kind: 'circle', center, radius, stroke, fill: null }, filled: false }];
      }
      // y gespiegelt: Der Bogen beginnt am DXF-Ende und läuft mit positivem Winkel zurück.
      const startAngle = mod(-Math.round((e.startAngle + e.sweep) * 1000));
      return [
        {
          object: { kind: 'arc', center, radius, startAngle, sweepAngle, stroke },
          filled: false,
        },
      ];
    }
    case 'text': {
      const content = clip(
        printable(e.content.replace(/\r\n?/g, '\n').replace(/\t/g, ' '), '\n'),
        PageObjectLimits.maxTextLength,
      );
      if (content.trim() === '') return [];
      return [
        {
          object: {
            kind: 'text',
            position: point(e.x, e.y),
            content,
            height: clamp(
              Math.round(e.height * factor),
              PageObjectLimits.minTextHeight,
              PageObjectLimits.maxTextHeight,
            ),
            rotation: mod(-Math.round(e.rotation * 1000)),
            hAlign: e.hAlign,
            vAlign: e.vAlign,
            font: 'standard',
            color: resolved ? effective : own,
          },
          filled: false,
        },
      ];
    }
  }
}

function boundsOf(object: PageObject): Box {
  // Nur die Geometrie zählt, nicht die Strichbreite.
  const bare =
    'stroke' in object ? { ...object, stroke: { ...object.stroke, width: null } } : object;
  return getObjectBounds(bare, approximateTextMetrics);
}

/** Ein nur aus Leerzeichen bestehender Name ist keiner: Layer „0“. */
function layerName(name: string): string {
  const cleaned = clip(printable(name), LayerLimits.nameMaxLength);
  return cleaned.trim() === '' ? '0' : cleaned;
}

/** Vorhandener eigener Layer gleichen Namens (DXF unterscheidet Groß-/Kleinschreibung nicht). */
function findLayer(state: DocumentState, name: string): Layer | undefined {
  const folded = name.toLowerCase();
  const own = [...state.layers.values()]
    .filter((l) => l.builtinKey === null && l.name.toLowerCase() === folded)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1));
  return own.find((l) => l.name === name) ?? own[0];
}

const emptyPlan = (problem: DxfImportProblem): Analysis => ({
  plan: {
    objectCount: 0,
    bounds: null,
    fitsSheet: true,
    newLayerNames: [],
    droppedCount: 0,
    problem,
  },
  changes: [],
});

function analyse(
  state: DocumentState,
  drawing: DxfDrawing,
  options: DxfImportOptions,
  generateId: () => EntityId,
): Analysis {
  if (!validOptions(options)) return emptyPlan('invalidOptions');
  const page = state.pages.get(options.pageId);
  if (page === undefined) return emptyPlan('pageMissing');
  const mode = options.layerMode;
  const single = mode.type === 'single' ? state.layers.get(mode.layerId) : undefined;
  if (mode.type === 'single' && single === undefined) return emptyPlan('layerMissing');

  const factor = (options.millimetersPerUnit * 100) / options.scaleDenominator;
  const anchor = anchorOf(drawing);
  const point = (x: number, y: number): Point => ({
    x: Math.round(options.position.x + x * factor - anchor.minX * factor) + 0,
    y: Math.round(options.position.y + anchor.maxY * factor - y * factor) + 0,
  });

  const dxfLayers = new Map(drawing.layers.map((l) => [l.name, l]));
  const wanted = options.layerNames === null ? null : new Set(options.layerNames);
  const selected = (name: string): boolean =>
    wanted === null ? dxfLayers.get(name)?.hidden !== true : wanted.has(name);

  interface Placed {
    readonly draft: Draft;
    readonly source: string;
  }
  const placed: Placed[] = [];
  let droppedCount = 0;
  for (const e of drawing.entities) {
    if (!selected(e.layer)) continue;
    const dxfLayer = dxfLayers.get(e.layer) ?? {
      color: '#000000',
      lineWidth: null,
      lineType: 'solid' as const,
    };
    const drafts = draftsOf(e, dxfLayer, mode.type === 'single', point, factor);
    if (drafts.length === 0) droppedCount++;
    for (const draft of drafts) placed.push({ draft, source: e.layer });
  }
  // Stabil: erst alle Flächen, dann alles andere, jeweils in der Reihenfolge der Datei.
  placed.sort((a, b) => Number(b.draft.filled) - Number(a.draft.filled));

  // --- Layer -----------------------------------------------------------------------------------
  const changes: EntityChange[] = [];
  const newLayerNames: string[] = [];
  const targets = new Map<string, Layer>();
  let locked = false;
  if (single !== undefined) {
    locked = single.locked;
  } else {
    const used = new Set(placed.map((p) => p.source));
    let top = -1;
    for (const l of state.layers.values()) top = Math.max(top, l.sortOrder);
    const created = new Map<string, Layer>();
    // Reihenfolge der Layertabelle, danach Layer, die nur an Elementen stehen.
    for (const source of new Set([...dxfLayers.keys(), ...used])) {
      if (!used.has(source)) continue;
      const name = layerName(source);
      let layer = findLayer(state, name) ?? created.get(name.toLowerCase());
      if (layer === undefined) {
        const dxf = dxfLayers.get(source);
        layer = {
          id: generateId(),
          name,
          builtinKey: null,
          color: lower(dxf?.color ?? '#000000'),
          lineWidth: widthOf(dxf?.lineWidth ?? null) ?? 25,
          lineType: dxf?.lineType ?? 'solid',
          visible: true,
          locked: false,
          printable: true,
          sortOrder: ++top,
        };
        created.set(name.toLowerCase(), layer);
        newLayerNames.push(name);
        changes.push({ kind: 'layer', id: layer.id, before: null, after: layer });
      }
      locked ||= layer.locked;
      targets.set(source, layer);
    }
  }

  // --- Objekte ---------------------------------------------------------------------------------
  const topZ = new Map<EntityId, number>();
  for (const id of state.getPageObjectIds(page.id)) {
    const o = state.pageObjects.get(id);
    if (o !== undefined) topZ.set(o.layerId, Math.max(topZ.get(o.layerId) ?? 0, o.z));
  }
  let bounds: Box | null = null;
  let outOfRange = false;
  for (const { draft, source } of placed) {
    const layerId = (single ?? targets.get(source))?.id ?? '';
    const z = (topZ.get(layerId) ?? 0) + 1;
    topZ.set(layerId, z);
    const id = generateId();
    const object = { ...draft.object, id, pageId: page.id, layerId, z } as PageObject;
    try {
      checkPageObject(object);
    } catch (error) {
      if (!(error instanceof ValidationFailure)) throw error;
      outOfRange = true;
      continue;
    }
    const box = boundsOf(object);
    bounds = bounds === null ? box : boxUnion(bounds, box);
    changes.push({ kind: 'pageObject', id, before: null, after: object });
  }

  const size = PageFormats[page.format];
  const [width, height] =
    page.orientation === 'landscape' ? [size.height, size.width] : [size.width, size.height];
  const fitsSheet =
    !outOfRange &&
    (bounds === null ||
      (bounds.minX >= 0 && bounds.minY >= 0 && bounds.maxX <= width && bounds.maxY <= height));

  const problem: DxfImportProblem | null = locked
    ? 'layerLocked'
    : outOfRange
      ? 'outOfRange'
      : placed.length === 0
        ? 'nothingToImport'
        : state.layers.size + newLayerNames.length > LayerLimits.maxLayers
          ? 'tooManyLayers'
          : state.getPageObjectIds(page.id).length + placed.length >
                PageObjectLimits.maxObjectsPerPage || changes.length > ChangeSetLimits.maxChanges
            ? 'tooManyObjects'
            : null;

  return {
    plan: {
      objectCount: placed.length,
      bounds,
      fitsSheet,
      newLayerNames,
      droppedCount,
      problem,
    },
    changes,
  };
}

/** Contract `PlanDxfImport`. */
export const planDxfImport: PlanDxfImport = (state, drawing, options) => {
  // Die Vorschau braucht nur gültige, unterschiedliche IDs.
  let next = 0;
  const id = (): EntityId => `00000000-0000-4000-9000-${(++next).toString(16).padStart(12, '0')}`;
  return analyse(state, drawing, options, id).plan;
};

/** Contract `CreateDxfImportCommand`: ein Undo-Schritt. Ein Problem der Vorschau lehnt den Befehl ab. */
export const createDxfImportCommand: CreateDxfImportCommand = (drawing, options) => ({
  labelKey: 'commands.importDxf',
  prepare({ state, generateId }) {
    const { plan, changes } = analyse(state, drawing, options, generateId);
    return plan.problem === null ? ok({ changes }) : err(fail(plan.problem));
  },
});
