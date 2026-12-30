import type { EntityId, PageObject, PageObjectKind, StrokeStyle } from '../contracts/document';
import {
  BuiltinIds,
  LineTypes,
  PageObjectKinds,
  TextHAligns,
  TextVAligns,
} from '../contracts/document';
import type { Rng } from './rng';
import { WiringPageObjectKinds, type WiringPageObject } from '../contracts/wiring';

/** Zeichenbereich für erzeugte Objekte: A3 quer mit Rand (1/100 mm). */
export const RandomArea = { minX: 4500, maxX: 38_000, minY: 4500, maxY: 26_000 } as const;

const COLORS = ['#000000', '#ff0000', '#0000ff', '#008000', '#800080', '#ff8800'] as const;

function stroke(rng: Rng): StrokeStyle {
  return {
    color: rng.bool(0.5) ? null : rng.pick(COLORS),
    width: rng.bool(0.5) ? null : rng.int(10, 100),
    lineType: rng.bool(0.5) ? null : rng.pick(LineTypes),
  };
}

export interface RandomObjectContext {
  readonly id: EntityId;
  readonly pageId: EntityId;
  readonly layerId: EntityId;
  readonly z: number;
}

/**
 * Objektarten ohne Verweise (Symbolinstanzen und Leitungsobjekte erzeugen `generatePerfSymbols`,
 * `generatePerfWires` und `generateRandomChangeSet`).
 */
export type GraphicObjectKind = Exclude<
  PageObjectKind,
  // Bilder brauchen Daten in der Ablage (M15); Zufallstests dazu legen sie selbst an.
  'symbol' | WiringPageObject['kind'] | 'cableDefinition' | 'cabinetView' | 'image'
>;
export const GraphicObjectKinds: readonly GraphicObjectKind[] = PageObjectKinds.filter(
  (k): k is GraphicObjectKind =>
    k !== 'symbol' &&
    k !== 'cableDefinition' &&
    k !== 'cabinetView' &&
    k !== 'image' &&
    !(WiringPageObjectKinds as readonly string[]).includes(k),
);

/** Erzeugt ein gültiges Zufallsobjekt der gewünschten Art innerhalb von `RandomArea`. */
export function createRandomObject(
  rng: Rng,
  ctx: RandomObjectContext,
  kind: GraphicObjectKind,
): PageObject {
  const base = { id: ctx.id, pageId: ctx.pageId, layerId: ctx.layerId, z: ctx.z };
  const x = rng.int(RandomArea.minX, RandomArea.maxX - 3000);
  const y = rng.int(RandomArea.minY, RandomArea.maxY - 3000);
  switch (kind) {
    case 'line':
      return {
        ...base,
        kind,
        start: { x, y },
        end: { x: x + rng.int(-2500, 2500), y: y + rng.int(-2500, 2500) },
        stroke: stroke(rng),
      };
    case 'polyline': {
      const closed = rng.bool(0.5);
      return {
        ...base,
        kind,
        points: Array.from({ length: 5 }, () => ({
          x: x + rng.int(-1500, 1500),
          y: y + rng.int(-1500, 1500),
        })),
        closed,
        stroke: stroke(rng),
        fill: closed && rng.bool(0.4) ? rng.pick(COLORS) : null,
      };
    }
    case 'rectangle':
      return {
        ...base,
        kind,
        origin: { x, y },
        width: rng.int(100, 2500),
        height: rng.int(100, 2500),
        stroke: stroke(rng),
        fill: rng.bool(0.3) ? rng.pick(COLORS) : null,
      };
    case 'circle':
      return {
        ...base,
        kind,
        center: { x: x + 1000, y: y + 1000 },
        radius: rng.int(50, 1000),
        stroke: stroke(rng),
        fill: rng.bool(0.3) ? rng.pick(COLORS) : null,
      };
    case 'arc': {
      const sweep = rng.int(1000, 359_000);
      return {
        ...base,
        kind,
        center: { x: x + 1000, y: y + 1000 },
        radius: rng.int(50, 1000),
        startAngle: rng.int(0, 359_999),
        sweepAngle: rng.bool() ? sweep : -sweep,
        stroke: stroke(rng),
      };
    }
    case 'text':
      return {
        ...base,
        kind,
        position: { x, y },
        content: rng.bool(0.3)
          ? `Text ${String(rng.int(0, 999))}\nZeile 2`
          : `T${String(rng.int(0, 99_999))}`,
        height: rng.int(150, 700),
        rotation: rng.pick([0, 0, 0, 90_000, 45_000, rng.int(0, 359_999)]),
        hAlign: rng.pick(TextHAligns),
        vAlign: rng.pick(TextVAligns),
        font: 'standard',
        color: rng.bool(0.7) ? null : rng.pick(COLORS),
      };
    case 'dimension':
      return {
        ...base,
        kind,
        start: { x, y },
        end: { x: x + rng.int(-2500, 2500), y: y + rng.int(-2500, 2500) },
        orientation: rng.pick(['aligned', 'horizontal', 'vertical'] as const),
        offset: rng.int(-1500, 1500),
        decimals: rng.int(0, 2),
        textOverride: rng.bool(0.1) ? 'ca.' : null,
        textHeight: rng.pick([250, 350, 500]),
        stroke: stroke(rng),
      };
  }
}

/** Layer-Vorgabe je Objektart (Text → Text-Layer, Bemaßung → Bemaßungs-Layer, sonst Grafik). */
export function defaultLayerFor(kind: PageObjectKind): EntityId {
  if (kind === 'text') return BuiltinIds.layers.text;
  if (kind === 'dimension') return BuiltinIds.layers.dimensions;
  if (kind === 'symbol') return BuiltinIds.layers.symbols;
  if (kind === 'wire' || kind === 'junction') return BuiltinIds.layers.wires;
  if (kind === 'potentialConnector' || kind === 'continuation') return BuiltinIds.layers.connectors;
  return BuiltinIds.layers.graphics;
}
