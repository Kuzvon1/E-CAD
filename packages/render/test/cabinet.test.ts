import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Box, DrawCommand } from '@ecad/core';
import { BuiltinIds } from '@ecad/core';
import { buildGoldenCabinet } from '@ecad/core/test-support';
import {
  buildCabinetSurfaceScene,
  buildPageDisplayList,
  displayListToJson,
  displayListToSvg,
} from '../src/index';
import { nonIntegerNumbers, sceneContext, stateOf } from './helpers';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'golden');
const update = process.env['ECAD_UPDATE_GOLDEN'] === '1';

function expectGolden(name: string, actual: string): void {
  const file = join(dir, name);
  if (update) {
    writeFileSync(file, actual, 'utf8');
    return;
  }
  expect(existsSync(file), `Golden-Datei fehlt: ${name} (ECAD_UPDATE_GOLDEN=1)`).toBe(true);
  expect(actual).toBe(readFileSync(file, 'utf8'));
}

const { snapshot, ids } = buildGoldenCabinet();
const state = stateOf(snapshot);
const list = buildPageDisplayList(ids.page, sceneContext(state));
const viewItem = (id: string) => {
  const item = list.items.find((i) => i.source.type === 'object' && i.source.objectId === id);
  if (item === undefined) throw new Error('view item');
  return item;
};

function pointsOf(c: DrawCommand): [number, number][] {
  switch (c.op) {
    case 'line':
      return [
        [c.x1, c.y1],
        [c.x2, c.y2],
      ];
    case 'rect':
      return [
        [c.x, c.y],
        [c.x + c.width, c.y + c.height],
      ];
    case 'polyline':
      return c.points.flatMap((v, i): [number, number][] =>
        i % 2 === 0 ? [[v, c.points[i + 1] ?? 0]] : [],
      );
    case 'text':
      return [[c.x, c.y]];
    default:
      return [];
  }
}

const contains = (box: Box, [x, y]: [number, number]): boolean =>
  x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY;

describe('Aufbauplan (Seite =A1+S1/4)', () => {
  it('matches the golden display list and SVG', () => {
    expectGolden('page-cabinet-4.displaylist.json', displayListToJson(list));
    expectGolden('page-cabinet-4.svg', displayListToSvg(list));
  });

  it('draws whole 1/100 mm, the plate 100 mm wide, everything inside the item bounds', () => {
    expect(nonIntegerNumbers(list)).toEqual([]);
    const plate = viewItem(ids.views.plate);
    expect(plate.commands[0]).toMatchObject({ op: 'rect', width: 10_000, height: 14_000 });
    for (const id of [ids.views.plate, ids.views.door]) {
      const item = viewItem(id);
      const outside = item.commands.flatMap(pointsOf).filter((p) => !contains(item.bounds, p));
      expect(outside).toEqual([]);
    }
  });

  it('hides the view with its layer', () => {
    const hidden = stateOf({
      ...snapshot,
      layers: snapshot.layers.map((l) =>
        l.id === BuiltinIds.layers.cabinet ? { ...l, visible: false } : l,
      ),
    });
    const items = buildPageDisplayList(ids.page, sceneContext(hidden)).items;
    expect(items.some((i) => i.layerId === BuiltinIds.layers.cabinet)).toBe(false);
  });
});

describe('buildCabinetSurfaceScene', () => {
  const scene = buildCabinetSurfaceScene(state, {
    surfaceId: ids.surfaces.plate,
    language: 'de',
  });

  it('shows one surface without frame, moved to the margin', () => {
    expect(scene.list.items.map((i) => i.source.type)).toEqual(['sheet', 'object']);
    expect(scene.view.bounds.minX).toBe(500);
    expect(scene.view.bounds.minY).toBe(500);
    expect(scene.list.sheetWidth).toBe(scene.view.bounds.maxX + 500);
    expect(scene.list.items[1]?.commands.length).toBe(viewItem(ids.views.plate).commands.length);
  });

  it('converts between surface and drawing coordinates', () => {
    const origin = scene.toSheet({ x: 0, y: 0 });
    expect(origin).toEqual({ x: scene.view.surfaceBox.minX, y: scene.view.surfaceBox.minY });
    expect(scene.toSheet({ x: 50_000, y: 70_000 })).toEqual({
      x: scene.view.surfaceBox.maxX,
      y: scene.view.surfaceBox.maxY,
    });
    expect(scene.toSurface(scene.toSheet({ x: 12_000, y: 34_500 }))).toEqual({
      x: 12_000,
      y: 34_500,
    });
  });
});
