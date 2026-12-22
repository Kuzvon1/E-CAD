import type { CabinetDimensionSet } from '../contracts/cabinet';
import type { CabinetGraphic } from '../contracts/cabinetLayout';
import type { Box, Coord, Point } from '../contracts/geometry';
import type { Language } from '../contracts/project';
import type { TextMetricsProvider } from '../contracts/query';
import { computeDimensionGeometry, formatMeasure, DimensionStyle } from '../model/dimension';
import type { SurfaceGeometry } from './layout';
import { linearPartAxis } from './geometry';

/**
 * Automatic dimension chains of a cabinet view (ADR 0047). Horizontal chains lie below the surface, vertical
 * chains left of it; the innermost chain is the most detailed one. The numbers are real millimetres from the
 * model, never derived from sheet coordinates. All sizes here are sheet sizes (1/100 mm on the page).
 */

export const CabinetDimensionStyle = {
  textHeight: 250,
  /** Distance of the first chain from the surface. */
  firstOffset: 800,
  /** Smallest distance between two chains. */
  chainGap: 700,
  /**
   * The approximate metrics are narrower than the printed font (Noto Sans digits are about 0.8 × cap height).
   * Used only to decide whether a text fits.
   */
  printWidthFactor: 1.35,
} as const;

const TEXT_GAP = DimensionStyle.textGapFactor * CabinetDimensionStyle.textHeight;
/** Distance between two text rows on one chain. */
const ROW_PITCH = CabinetDimensionStyle.textHeight + 100;

/** Millimetres with at most two decimals and no trailing zeros (`102,5`). */
export function formatCabinetMeasure(value: Coord, language: Language): string {
  const digits = value % 100 === 0 ? 0 : value % 10 === 0 ? 1 : 2;
  return formatMeasure(value / 100, digits, language);
}

/** Chain = ascending, distinct model coordinates along one axis of the surface. */
type Chain = readonly Coord[];

function chainOf(values: readonly Coord[]): Chain {
  return [...new Set(values)].sort((a, b) => a - b);
}

function chainsOf(
  geometry: SurfaceGeometry,
  sets: readonly CabinetDimensionSet[],
  axis: 'x' | 'y',
): readonly Chain[] {
  const { surface, rails, items } = geometry;
  const extent = axis === 'x' ? surface.width : surface.height;
  const chains: Chain[] = [];
  const closed = (values: readonly Coord[]): Chain => chainOf([0, ...values, extent]);

  if (sets.includes('surfaceItems')) {
    const centres = items
      .filter((i) => i.railId === null)
      .map((i) =>
        axis === 'x'
          ? Math.floor((i.box.minX + i.box.maxX) / 2)
          : Math.floor((i.box.minY + i.box.maxY) / 2),
      );
    if (centres.length > 0) chains.push(closed(centres));
  }
  if (sets.includes('rails')) {
    // Across the rails: their axes. Along the rails: start and end, one chain per distinct pair.
    const across = rails.filter(
      (r) => r.rail.orientation === (axis === 'y' ? 'horizontal' : 'vertical'),
    );
    if (across.length > 0) {
      chains.push(closed(across.map((r) => linearPartAxis(r.rail.orientation, r.box))));
    }
    for (const r of rails) {
      if (r.rail.orientation !== (axis === 'x' ? 'horizontal' : 'vertical')) continue;
      chains.push(closed(axis === 'x' ? [r.box.minX, r.box.maxX] : [r.box.minY, r.box.maxY]));
    }
  }
  const overall = sets.includes('overall') ? closed([]) : null;
  if (overall !== null) chains.push(overall);

  // Identical chains only once; the overall dimension stays outermost.
  const seen = new Set<string>(overall === null ? [] : [overall.join()]);
  return chains.filter((chain) => {
    if (chain === overall) return true;
    const key = chain.join();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** A text of one chain, positioned along the chain axis and in a row beside the dimension line. */
interface PlacedText {
  readonly text: string;
  /** Anchor along the chain axis (sheet coordinate). */
  readonly along: Coord;
  readonly hAlign: 'left' | 'center' | 'right';
  /** 0 = standard side of `computeDimensionGeometry`, 1 = other side, 2 = standard side further out, … */
  readonly row: number;
}

/**
 * Places the numbers of one chain so that they do not overlap: centred above the segment if it fits, beyond the
 * chain end for a narrow first or last segment, otherwise in the next free row.
 */
function placeTexts(
  points: readonly Coord[],
  values: readonly Coord[],
  reversed: boolean,
  language: Language,
  metrics: TextMetricsProvider,
): PlacedText[] {
  const height = CabinetDimensionStyle.textHeight;
  const taken: (readonly [number, number])[][] = [];
  const free = (row: number, from: number, to: number): boolean =>
    (taken[row] ?? []).every(([a, b]) => to <= a || from >= b);
  const out: PlacedText[] = [];
  const segments = points.length - 1;
  const items = [...Array(segments).keys()].map((i) => {
    const a = points[i] ?? 0;
    const b = points[i + 1] ?? 0;
    const text = formatCabinetMeasure((values[i + 1] ?? 0) - (values[i] ?? 0), language);
    const width = Math.ceil(
      metrics.measureLine(text, height, 'standard') * CabinetDimensionStyle.printWidthFactor,
    );
    return { i, a, b, length: Math.abs(b - a), text, width, fits: width + 60 <= Math.abs(b - a) };
  });
  // Texts that fit are fixed first, narrow ones dodge around them.
  for (const item of [...items.filter((t) => t.fits), ...items.filter((t) => !t.fits)]) {
    const mid = Math.round((item.a + item.b) / 2);
    let along = mid;
    let hAlign: PlacedText['hAlign'] = 'center';
    let from = mid - item.width / 2;
    if (!item.fits && (item.i === 0 || item.i === segments - 1)) {
      // Outward along the axis; `reversed` = model direction runs towards smaller sheet coordinates.
      const atStart = item.i === 0;
      const end = atStart ? item.a : item.b;
      const direction = atStart !== reversed ? -1 : 1;
      const arrow = item.length < 2 * height ? height : 0;
      along = end + direction * (arrow + 60);
      from = direction < 0 ? along - item.width : along;
      // Reading direction: left to right, on vertical chains bottom to top.
      const extendsForward = direction > 0;
      hAlign = extendsForward !== reversed ? 'left' : 'right';
    }
    let row = 0;
    while (!free(row, from, from + item.width)) row++;
    (taken[row] ??= []).push([from, from + item.width]);
    out[item.i] = { text: item.text, along, hAlign, row };
  }
  return out;
}

/** Distance the rows of a chain reach to its standard side and to the other side. */
function reach(texts: readonly PlacedText[]): { standard: number; other: number } {
  let standard = 0;
  let other = 0;
  for (const { row } of texts) {
    const extent = TEXT_GAP + CabinetDimensionStyle.textHeight + Math.floor(row / 2) * ROW_PITCH;
    if (row % 2 === 0) standard = Math.max(standard, extent);
    else other = Math.max(other, extent);
  }
  return { standard, other };
}

const roundPoint = (p: { readonly x: number; readonly y: number }): Point => ({
  x: Math.round(p.x),
  y: Math.round(p.y),
});

export interface CabinetDimensionInput {
  readonly geometry: SurfaceGeometry;
  readonly sets: readonly CabinetDimensionSet[];
  /** Surface rectangle on the sheet. */
  readonly surfaceBox: Box;
  /** Model coordinate → sheet coordinate. */
  readonly toSheet: (p: Point) => Point;
  readonly language: Language;
  readonly metrics: TextMetricsProvider;
}

/** Lines and arrows of all chains, and their texts (returned separately: texts are drawn last but one). */
export function cabinetDimensionGraphics(input: CabinetDimensionInput): CabinetGraphic[] {
  const { geometry, sets, surfaceBox, toSheet, language, metrics } = input;
  const out: CabinetGraphic[] = [];
  const role = 'dimension';
  const height = CabinetDimensionStyle.textHeight;

  for (const axis of ['x', 'y'] as const) {
    const horizontal = axis === 'x';
    // Vertical chains: the text baseline reads bottom to top, i.e. against the model's y axis.
    const reversed = !horizontal;
    let offset = 0;
    let outer = 0;
    for (const [level, chain] of chainsOf(geometry, sets, axis).entries()) {
      const sheet = chain.map((v) =>
        horizontal ? toSheet({ x: v, y: 0 }).x : toSheet({ x: 0, y: v }).y,
      );
      const texts = placeTexts(sheet, chain, reversed, language, metrics);
      const extent = reach(texts);
      // Outward = away from the surface: below a horizontal chain (other side), left of a vertical one.
      const inward = horizontal ? extent.standard : extent.other;
      offset =
        level === 0
          ? Math.max(CabinetDimensionStyle.firstOffset, inward + 200)
          : offset + Math.max(CabinetDimensionStyle.chainGap, outer + inward + 150);
      outer = horizontal ? extent.other : extent.standard;

      for (let i = 0; i + 1 < sheet.length; i++) {
        const a = sheet[i] ?? 0;
        const b = sheet[i + 1] ?? 0;
        const g = computeDimensionGeometry({
          start: horizontal ? { x: a, y: surfaceBox.maxY } : { x: surfaceBox.minX, y: a },
          end: horizontal ? { x: b, y: surfaceBox.maxY } : { x: surfaceBox.minX, y: b },
          orientation: horizontal ? 'horizontal' : 'vertical',
          offset: horizontal ? offset : -offset,
          decimals: 0,
          textOverride: '',
          textHeight: height,
        });
        // Neighbouring segments share their extension line.
        for (const e of i === 0 ? g.extensionLines : [g.extensionLines[1]]) {
          out.push({ kind: 'line', role, start: roundPoint(e.start), end: roundPoint(e.end) });
        }
        out.push({
          kind: 'line',
          role,
          start: roundPoint(g.dimensionLine.start),
          end: roundPoint(g.dimensionLine.end),
        });
        for (const arrow of g.arrowheads) {
          out.push({
            kind: 'arrow',
            role,
            points: [roundPoint(arrow.tip), roundPoint(arrow.base1), roundPoint(arrow.base2)],
          });
        }
        const placed = texts[i];
        if (placed === undefined) continue;
        const step = Math.floor(placed.row / 2) * ROW_PITCH;
        const standardSide = placed.row % 2 === 0;
        // Baseline relative to the line; the standard side is above resp. left of it.
        const baseline = standardSide ? -(TEXT_GAP + step) : TEXT_GAP + height + step;
        const line = horizontal ? g.dimensionLine.start.y : g.dimensionLine.start.x;
        const across = Math.round(line + baseline);
        out.push({
          kind: 'text',
          role,
          position: horizontal ? { x: placed.along, y: across } : { x: across, y: placed.along },
          text: placed.text,
          height,
          rotation: horizontal ? 0 : 270_000,
          hAlign: placed.hAlign,
          vAlign: 'baseline',
          maxWidth: null,
        });
      }
    }
  }
  return out;
}
