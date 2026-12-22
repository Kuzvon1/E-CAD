import { describe, expect, it } from 'vitest';
import type {
  Box,
  CabinetGraphic,
  CabinetViewObject,
  DocumentState,
  Language,
} from '../../src/index';
import {
  approximateTextMetrics,
  cabinetTextInput,
  computeCabinetLayout,
  hitTestCabinetSurface,
  layoutCabinetView,
  layoutText,
} from '../../src/index';
import { byId, golden, ids, mm, placementId, remount, stateWith } from './fixture';

const viewOf = (surface: 'plate' | 'door', scale = 5): CabinetViewObject => {
  const view = golden.snapshot.pageObjects.find((o) => o.id === ids.views[surface]);
  if (view?.kind !== 'cabinetView') throw new Error('view');
  return { ...view, scale };
};

const layout = (
  state: DocumentState,
  view: CabinetViewObject,
  language: Language = 'de',
): ReturnType<typeof layoutCabinetView> =>
  layoutCabinetView(state, view, { metrics: approximateTextMetrics, language });

type Text = Extract<CabinetGraphic, { kind: 'text' }>;
const texts = (graphics: readonly CabinetGraphic[], role: CabinetGraphic['role']): Text[] =>
  graphics.filter((g): g is Text => g.kind === 'text' && g.role === role);

const byNumber = (a: string, b: string): number =>
  Number(a.replace(',', '.')) - Number(b.replace(',', '.'));

/** Dimension numbers below (`rotation` 0) and left of the surface, ascending. */
function measures(state: DocumentState, view: CabinetViewObject) {
  const all = texts(layout(state, view).graphics, 'dimension');
  const values = (rotation: number): string[] =>
    all
      .filter((t) => t.rotation === rotation)
      .map((t) => t.text)
      .sort(byNumber);
  return { horizontal: values(0), vertical: values(270_000) };
}

const textBox = (t: Text): Box => layoutText(cabinetTextInput(t), approximateTextMetrics).bounds;
const overlap = (a: Box, b: Box): boolean =>
  a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

const state = stateWith();

describe('layoutCabinetView', () => {
  it.each([5, 10])('dimension numbers are the model values at 1:%i', (scale) => {
    expect(measures(state, viewOf('plate', scale))).toEqual({
      horizontal: ['20', '60', '420', '500'],
      vertical: ['120', '180', '200', '200', '700'],
    });
    expect(measures(state, viewOf('door', scale))).toEqual({
      horizontal: ['60', '115', '385', '560'],
      vertical: ['115', '645', '760'],
    });
  });

  it('draws the plate exactly 100 mm × 140 mm at 1:5 and the door 112 mm × 152 mm', () => {
    const plate = layout(state, viewOf('plate'));
    expect(plate.surfaceBox).toEqual({ minX: 6000, minY: 4500, maxX: 16_000, maxY: 18_500 });
    expect(layout(state, viewOf('door')).surfaceBox).toEqual({
      minX: 23_000,
      minY: 4500,
      maxX: 34_200,
      maxY: 19_700,
    });
    // The overall width dimension line below the plate is as long as the plate.
    const widest = plate.graphics
      .flatMap((g) => (g.kind === 'line' && g.start.y === g.end.y ? [g] : []))
      .filter((g) => g.start.y > plate.surfaceBox.maxY)
      .map((g) => Math.abs(g.end.x - g.start.x));
    expect(Math.max(...widest)).toBe(10_000);
  });

  it('titles the view and names every duct, rail and device', () => {
    const labels = texts(layout(state, viewOf('plate')).graphics, 'label').map((t) => t.text);
    expect(labels).toContain('Schaltschrank S1 – Montageplatte  1:5');
    for (const name of ['KK1  40×60', 'KK5  40×60', 'TS1', 'TS2', 'TS3', '-A1', '-K2', '-X3']) {
      expect(labels).toContain(name);
    }
    expect(texts(layout(state, viewOf('door')).graphics, 'label').map((t) => t.text)).toEqual(
      expect.arrayContaining(['-P1', '-P2']),
    );
  });

  it('draws terminal divisions only from 1 mm sheet width', () => {
    const count = (scale: number): number =>
      layout(state, viewOf('plate', scale)).graphics.filter((g) => g.role === 'stripEntry').length;
    // 16 terminals and 6 end brackets; end plates and the partition (1.5 mm) stay below 1 mm on the sheet.
    expect(count(5)).toBe(22);
    // At 1:10 even the 8 mm end brackets are only 0.8 mm wide.
    expect(count(10)).toBe(0);
  });

  it('keeps designations and dimension numbers free of each other', () => {
    for (const scale of [5, 10]) {
      for (const surface of ['plate', 'door'] as const) {
        const graphics = layout(state, viewOf(surface, scale)).graphics;
        const all = [...texts(graphics, 'dimension'), ...texts(graphics, 'label')];
        const clashes = all.flatMap((a, i) =>
          all
            .slice(i + 1)
            .filter((b) => overlap(textBox(a), textBox(b)))
            .map((b) => `${String(scale)}: ${a.text} / ${b.text}`),
        );
        expect(clashes).toEqual([]);
      }
    }
  });

  it('dashes a part with a fallback size and marks it with ?', () => {
    const missing = stateWith((s) => ({
      articles: s.articles.map((a) =>
        a.orderNumber === 'BWN-HS-325'
          ? { ...a, dimensions: { width: null, height: mm(80), depth: mm(70) } }
          : a,
      ),
    }));
    const graphics = layout(missing, viewOf('plate')).graphics;
    const fallback = graphics.filter((g) => g.role === 'deviceFallback');
    expect(fallback).toHaveLength(1);
    expect(texts(graphics, 'label').map((t) => t.text)).toContain('-Q1 ?');
    expect(layout(state, viewOf('plate')).graphics.some((g) => g.role === 'deviceFallback')).toBe(
      false,
    );
  });

  it('turns parts and labels on a vertical rail and dimensions it', () => {
    const railId = '00000000-0000-4000-8000-0000000000f1';
    const vertical = stateWith((s) => ({
      cabinetRails: byId([
        ...s.cabinetRails,
        {
          id: railId,
          surfaceId: ids.surfaces.door,
          name: 'TS9',
          orientation: 'vertical' as const,
          position: { x: mm(400), y: mm(100) },
          length: mm(500),
          profileWidth: mm(35),
        },
      ]),
      cabinetPlacements: remount(s, { X1: { type: 'rail', railId, offset: 0, axisOffset: 0 } }),
    }));
    expect(measures(vertical, viewOf('door'))).toEqual({
      horizontal: ['115', '142,5', '385', '417,5', '560', '60'].sort(byNumber),
      vertical: ['100', '115', '160', '500', '645', '760'],
    });
    const graphics = layout(vertical, viewOf('door')).graphics;
    const divisions = graphics.flatMap((g) =>
      g.role === 'stripEntry' && g.kind === 'rect' ? [g.box] : [],
    );
    expect(divisions.length).toBeGreaterThan(0);
    for (const box of divisions) expect(box.maxX - box.minX).toBeGreaterThan(box.maxY - box.minY);
    expect(
      layout(vertical, viewOf('door'), 'en').graphics.some(
        (g) => g.kind === 'text' && g.text === '417.5',
      ),
    ).toBe(true);
  });

  it('bounds contain every graphic', () => {
    for (const surface of ['plate', 'door'] as const) {
      const { graphics, bounds } = layout(state, viewOf(surface));
      for (const g of graphics) {
        const points =
          g.kind === 'line'
            ? [g.start, g.end]
            : g.kind === 'arrow'
              ? g.points
              : (() => {
                  const b = g.kind === 'rect' ? g.box : textBox(g);
                  return [
                    { x: b.minX, y: b.minY },
                    { x: b.maxX, y: b.maxY },
                  ];
                })();
        for (const p of points) {
          expect(p.x).toBeGreaterThanOrEqual(bounds.minX);
          expect(p.x).toBeLessThanOrEqual(bounds.maxX);
          expect(p.y).toBeGreaterThanOrEqual(bounds.minY);
          expect(p.y).toBeLessThanOrEqual(bounds.maxY);
        }
      }
    }
  });

  it('is empty for an unknown surface', () => {
    const result = layout(state, { ...viewOf('plate'), surfaceId: 'missing' });
    expect(result.graphics).toEqual([]);
    expect(result.bounds).toEqual({ minX: 6000, minY: 4500, maxX: 6000, maxY: 4500 });
  });
});

describe('hitTestCabinetSurface', () => {
  const model = computeCabinetLayout(state);
  const hit = (x: number, y: number): string[] =>
    hitTestCabinetSurface(state, model, ids.surfaces.plate, { x: mm(x), y: mm(y) }, mm(1)).map(
      (p) => `${p.type}:${p.id}`,
    );

  it('returns the device before the rail below it', () => {
    expect(hit(90, 120)).toEqual([
      `placement:${placementId('A1')}`,
      `rail:${ids.rails['TS1'] ?? ''}`,
    ]);
  });

  it('finds rails, ducts and nothing', () => {
    expect(hit(400, 120)).toEqual([`rail:${ids.rails['TS1'] ?? ''}`]);
    expect(hit(300, 20)).toEqual([`duct:${ids.ducts['KK2'] ?? ''}`]);
    expect(hit(300, 70)).toEqual([]);
  });
});
