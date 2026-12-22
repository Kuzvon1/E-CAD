import type { CabinetOrientation, CabinetSurface } from '../contracts/cabinet';
import type {
  CabinetGraphic,
  CabinetItem,
  CabinetViewLayout,
  LayoutCabinetView,
} from '../contracts/cabinetLayout';
import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { Box, Coord, Point } from '../contracts/geometry';
import type { TextMetricsProvider } from '../contracts/query';
import { boxFromPoints } from '../geometry/box';
import { layoutText } from '../text/layout';
import { linearPartAxis } from './geometry';
import { buildCabinetGeometry, type SurfaceGeometry } from './layout';
import { CabinetDimensionStyle, cabinetDimensionGraphics } from './viewDimensions';

/**
 * The one place that draws a mounting surface (ADR 0047): bounds, hit test, page editor, cabinet window and PDF
 * all use these graphics. Positions scale with the view, text and arrow sizes are sheet sizes.
 */

export const CabinetViewStyle = {
  titleHeight: 350,
  /** Baseline of the title above the surface. */
  titleGap: 300,
  labelHeight: 250,
  ductLabelHeight: 200,
  railLabelHeight: 200,
  /** Terminal divisions are drawn from this width on the sheet (1 mm). */
  minEntryWidth: 100,
  /** Share of the strip height (across the rail) kept free for its designation above the divisions. */
  stripLabelShare: 0.45,
  /** Strongest compression of a designation before it moves below a free standing part. */
  minSqueeze: 0.6,
  /** Labels shrink with narrow parts down to this height. */
  minTextHeight: 150,
} as const;

const PADDING = 60;
const printFactor = CabinetDimensionStyle.printWidthFactor;

type TextGraphic = Extract<CabinetGraphic, { kind: 'text' }>;

function text(
  value: string,
  position: Point,
  height: Coord,
  options: Partial<Pick<TextGraphic, 'rotation' | 'hAlign' | 'vAlign' | 'maxWidth'>> = {},
): TextGraphic {
  return {
    kind: 'text',
    role: 'label',
    position,
    text: value,
    height,
    rotation: options.rotation ?? 0,
    hAlign: options.hAlign ?? 'center',
    vAlign: options.vAlign ?? 'middle',
    maxWidth: options.maxWidth ?? null,
  };
}

const centreOf = (box: Box): Point => ({
  x: Math.round((box.minX + box.maxX) / 2),
  y: Math.round((box.minY + box.maxY) / 2),
});

/**
 * Centred label inside `box`: horizontal if it fits, upright if only that fits, otherwise compressed along the
 * longer side. `preferred` wins if both fit (ducts follow their direction).
 */
function fittedLabel(
  value: string,
  box: Box,
  height: Coord,
  metrics: TextMetricsProvider,
  preferred: CabinetOrientation = 'horizontal',
): TextGraphic {
  const width = box.maxX - box.minX;
  const depth = box.maxY - box.minY;
  const needed = metrics.measureLine(value, height, 'standard') * printFactor + PADDING;
  const fits = { horizontal: needed <= width, vertical: needed <= depth };
  const other: CabinetOrientation = preferred === 'horizontal' ? 'vertical' : 'horizontal';
  const orientation = fits[preferred]
    ? preferred
    : fits[other]
      ? other
      : width >= depth
        ? 'horizontal'
        : 'vertical';
  const available = orientation === 'horizontal' ? width : depth;
  // Narrow parts (and small scales): the glyphs must not reach into the neighbour.
  const across = orientation === 'horizontal' ? depth : width;
  const size = Math.max(
    CabinetViewStyle.minTextHeight,
    Math.min(height, Math.floor(across * 0.75)),
  );
  return text(value, centreOf(box), size, {
    rotation: orientation === 'horizontal' ? 0 : 270_000,
    maxWidth: fits[orientation]
      ? null
      : Math.max(1, Math.floor((available - PADDING) / printFactor)),
  });
}

/** Moves designations below their part (`vAlign: top`) further down until they no longer overlap. */
function staggered(labels: readonly TextGraphic[], metrics: TextMetricsProvider): TextGraphic[] {
  const taken: Box[] = [];
  return labels.map((label) => {
    if (label.vAlign !== 'top') return label;
    const half = (metrics.measureLine(label.text, label.height, 'standard') * printFactor) / 2;
    const { x } = label.position;
    let y = label.position.y;
    const overlaps = (b: Box): boolean =>
      b.minX < x + half && x - half < b.maxX && b.minY < y + label.height && y < b.maxY;
    while (taken.some(overlaps)) y += label.height + PADDING;
    taken.push({ minX: x - half, minY: y, maxX: x + half, maxY: y + label.height });
    return { ...label, position: { x, y } };
  });
}

/** `-K1`, or `=A2-K1` if the same product code appears twice among the drawn devices. */
function designations(
  state: DocumentState,
  items: readonly CabinetItem[],
): ReadonlyMap<EntityId, string> {
  const count = new Map<string, number>();
  for (const item of items) {
    const code = state.devices.get(item.deviceId)?.productCode ?? '';
    count.set(code, (count.get(code) ?? 0) + 1);
  }
  return new Map(
    items.map((item) => {
      const device = state.devices.get(item.deviceId);
      const code = device?.productCode ?? '';
      const node = device?.functionNodeId ?? null;
      const prefix =
        (count.get(code) ?? 0) > 1 && node !== null
          ? `=${state.structureNodes.get(node)?.code ?? ''}`
          : '';
      return [item.deviceId, code === '' ? '' : `${prefix}-${code}`];
    }),
  );
}

const usesFallback = (item: CabinetItem): boolean =>
  item.size.missing.includes('width') || item.size.missing.includes('height');

interface DeviceGraphics {
  readonly shapes: readonly CabinetGraphic[];
  /** Terminal divisions, drawn after all devices. */
  readonly entries: readonly CabinetGraphic[];
  readonly label: TextGraphic | null;
}

function deviceGraphics(
  item: CabinetItem,
  name: string,
  sheet: (box: Box) => Box,
  metrics: TextMetricsProvider,
): DeviceGraphics {
  const box = sheet(item.box);
  const fallback = usesFallback(item);
  const role = fallback ? 'deviceFallback' : 'device';
  const rotation = item.rotation;
  const upright = rotation === 90_000 || rotation === 270_000;
  // Strip length runs along x, or along y if turned; the divisions use the far part across it.
  const share = CabinetViewStyle.stripLabelShare;
  const acrossMin = upright
    ? item.box.minX + Math.round((item.box.maxX - item.box.minX) * share)
    : item.box.minY + Math.round((item.box.maxY - item.box.minY) * share);

  const entries: CabinetGraphic[] = [];
  for (const entry of item.size.entries) {
    const end = entry.start + entry.width;
    const along =
      rotation === 0
        ? [item.box.minX + entry.start, item.box.minX + end]
        : rotation === 90_000
          ? [item.box.minY + entry.start, item.box.minY + end]
          : rotation === 180_000
            ? [item.box.maxX - end, item.box.maxX - entry.start]
            : [item.box.maxY - end, item.box.maxY - entry.start];
    const [from = 0, to = 0] = along;
    const rect = sheet(
      upright
        ? { minX: acrossMin, minY: from, maxX: item.box.maxX, maxY: to }
        : { minX: from, minY: acrossMin, maxX: to, maxY: item.box.maxY },
    );
    const sheetWidth = upright ? rect.maxY - rect.minY : rect.maxX - rect.minX;
    if (sheetWidth >= CabinetViewStyle.minEntryWidth) {
      entries.push({ kind: 'rect', role: 'stripEntry', box: rect });
    }
  }

  let labelBox = box;
  if (entries.length > 0) {
    labelBox = upright
      ? { ...box, maxX: box.minX + Math.round((box.maxX - box.minX) * share) }
      : { ...box, maxY: box.minY + Math.round((box.maxY - box.minY) * share) };
  }
  const value = fallback ? `${name} ?`.trim() : name;
  return {
    shapes: [{ kind: 'rect', role, box }],
    entries,
    label: value === '' ? null : deviceLabel(value, labelBox, item.railId === null, metrics),
  };
}

/**
 * Designation inside the part. A small part directly on the surface (lamp, button) that would need a strongly
 * compressed text gets it below instead; on rails the neighbours leave no room for that.
 */
function deviceLabel(
  value: string,
  box: Box,
  freeStanding: boolean,
  metrics: TextMetricsProvider,
): TextGraphic {
  const height = CabinetViewStyle.labelHeight;
  const label = fittedLabel(value, box, height, metrics);
  if (
    !freeStanding ||
    label.maxWidth === null ||
    label.maxWidth >= metrics.measureLine(value, height, 'standard') * CabinetViewStyle.minSqueeze
  ) {
    return label;
  }
  return text(value, { x: centreOf(box).x, y: box.maxY + PADDING }, height, { vAlign: 'top' });
}

/** Rail name at the free end of the rail; omitted if the devices reach up to the end. */
function railLabel(
  geometry: SurfaceGeometry,
  railId: EntityId,
  name: string,
  box: Box,
  orientation: CabinetOrientation,
  sheet: (box: Box) => Box,
  metrics: TextMetricsProvider,
): CabinetGraphic | null {
  const horizontal = orientation === 'horizontal';
  const occupied = geometry.items
    .filter((i) => i.railId === railId)
    .reduce(
      (max, i) => Math.max(max, horizontal ? i.box.maxX : i.box.maxY),
      horizontal ? box.minX : box.minY,
    );
  const rect = sheet(box);
  const free = sheet(
    horizontal ? { ...box, minX: Math.min(occupied, box.maxX) } : { ...box, minY: occupied },
  );
  const height = CabinetViewStyle.railLabelHeight;
  const needed = metrics.measureLine(name, height, 'standard') * printFactor + 2 * PADDING;
  const room = horizontal ? free.maxX - free.minX : free.maxY - free.minY;
  if (room < needed) return null;
  const axis = linearPartAxis(orientation, rect);
  return horizontal
    ? text(name, { x: rect.maxX - PADDING, y: axis }, height, { hAlign: 'right' })
    : text(name, { x: axis, y: rect.maxY - PADDING }, height, {
        rotation: 270_000,
        hAlign: 'left',
      });
}

function graphicBox(graphic: CabinetGraphic, metrics: TextMetricsProvider): Box | null {
  switch (graphic.kind) {
    case 'line':
      return boxFromPoints([graphic.start, graphic.end]);
    case 'rect':
      return graphic.box;
    case 'arrow':
      return boxFromPoints(graphic.points);
    case 'text':
      return layoutText(cabinetTextInput(graphic), metrics).bounds;
  }
}

/** Input of `layoutText` for a text graphic (same call for bounds, hit test and drawing). */
export function cabinetTextInput(graphic: TextGraphic) {
  return {
    position: graphic.position,
    content: graphic.text,
    height: graphic.height,
    rotation: graphic.rotation,
    hAlign: graphic.hAlign,
    vAlign: graphic.vAlign,
    font: 'standard' as const,
    maxWidth: graphic.maxWidth,
  };
}

function unionBounds(
  graphics: readonly CabinetGraphic[],
  start: Box,
  metrics: TextMetricsProvider,
): Box {
  let { minX, minY, maxX, maxY } = start;
  for (const graphic of graphics) {
    const box = graphicBox(graphic, metrics);
    if (box === null) continue;
    minX = Math.min(minX, box.minX);
    minY = Math.min(minY, box.minY);
    maxX = Math.max(maxX, box.maxX);
    maxY = Math.max(maxY, box.maxY);
  }
  return {
    minX: Math.floor(minX),
    minY: Math.floor(minY),
    maxX: Math.ceil(maxX),
    maxY: Math.ceil(maxY),
  };
}

function surfaceGeometryOf(
  state: DocumentState,
  surface: CabinetSurface,
): SurfaceGeometry | undefined {
  const [geometry] = buildCabinetGeometry(
    state,
    [surface.cabinetId],
    state.cabinetPlacements.values(),
  );
  return geometry?.surfaces.find((s) => s.surface.id === surface.id);
}

export const layoutCabinetView: LayoutCabinetView = (state, view, options): CabinetViewLayout => {
  const { metrics, language } = options;
  const { position, scale } = view;
  const surface = state.cabinetSurfaces.get(view.surfaceId);
  let geometry = surface === undefined ? undefined : surfaceGeometryOf(state, surface);
  if (surface === undefined || geometry === undefined) {
    const point = { minX: position.x, minY: position.y, maxX: position.x, maxY: position.y };
    return { graphics: [], bounds: point, surfaceBox: point };
  }
  if (options.layout !== undefined) {
    geometry = {
      ...geometry,
      items: options.layout.items.filter((i) => i.surfaceId === surface.id),
    };
  }

  const toSheet = (p: Point): Point => ({
    x: position.x + Math.round(p.x / scale),
    y: position.y + Math.round(p.y / scale),
  });
  const sheet = (box: Box): Box => {
    const min = toSheet({ x: box.minX, y: box.minY });
    const max = toSheet({ x: box.maxX, y: box.maxY });
    return { minX: min.x, minY: min.y, maxX: max.x, maxY: max.y };
  };
  const surfaceBox = sheet({ minX: 0, minY: 0, maxX: surface.width, maxY: surface.height });

  const shapes: CabinetGraphic[] = [{ kind: 'rect', role: 'surface', box: surfaceBox }];
  const labels: CabinetGraphic[] = [];
  for (const duct of geometry.ducts) {
    shapes.push({ kind: 'rect', role: 'duct', box: sheet(duct.box) });
    const data = state.cabinetDucts.get(duct.id);
    if (data === undefined) continue;
    const size = `${String(data.faceWidth / 100)}×${String(data.depth / 100)}`;
    labels.push(
      fittedLabel(
        `${data.name}  ${language === 'de' ? size.replaceAll('.', ',') : size}`,
        sheet(duct.box),
        CabinetViewStyle.ductLabelHeight,
        metrics,
        duct.orientation,
      ),
    );
  }
  for (const { rail, box } of geometry.rails) {
    shapes.push({ kind: 'rect', role: 'rail', box: sheet(box) });
    const label = railLabel(geometry, rail.id, rail.name, box, rail.orientation, sheet, metrics);
    if (label !== null) labels.push(label);
  }
  const names = designations(state, geometry.items);
  const devices = geometry.items.map((item) =>
    deviceGraphics(item, names.get(item.deviceId) ?? '', sheet, metrics),
  );
  for (const device of devices) shapes.push(...device.shapes);
  for (const device of devices) shapes.push(...device.entries);
  labels.push(
    ...staggered(
      devices.flatMap((d) => (d.label === null ? [] : [d.label])),
      metrics,
    ),
  );

  const cabinet = state.cabinets.get(surface.cabinetId);
  labels.push(
    text(
      `${cabinet?.name ?? ''} – ${surface.name}  1:${String(scale)}`,
      { x: surfaceBox.minX, y: surfaceBox.minY - CabinetViewStyle.titleGap },
      CabinetViewStyle.titleHeight,
      { hAlign: 'left', vAlign: 'baseline' },
    ),
  );

  const graphics = [
    ...shapes,
    ...labels,
    ...cabinetDimensionGraphics({
      geometry,
      sets: view.dimensions,
      surfaceBox,
      toSheet,
      language,
      metrics,
    }),
  ];
  return { graphics, surfaceBox, bounds: unionBounds(graphics, surfaceBox, metrics) };
};
