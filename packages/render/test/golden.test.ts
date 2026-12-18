import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DocumentSnapshot, PageObject } from '@ecad/core';
import { BuiltinIds } from '@ecad/core';
import { buildEmptySnapshot, buildGoldenDocument } from '@ecad/core/test-support';
import { buildPageDisplayList, displayListToJson, displayListToSvg } from '../src/index';
import { pageIdBy, sceneContext, stateOf } from './helpers';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'golden');
const update = process.env['ECAD_UPDATE_GOLDEN'] === '1';

/** Vergleicht mit Golden-Datei; Aktualisierung nur mit ECAD_UPDATE_GOLDEN=1. */
function expectGolden(name: string, actual: string): void {
  const file = join(dir, name);
  if (update) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, actual, 'utf8');
    return;
  }
  expect(existsSync(file), `Golden-Datei fehlt: ${name} (ECAD_UPDATE_GOLDEN=1)`).toBe(true);
  expect(actual).toBe(readFileSync(file, 'utf8'));
}

/** A4 hoch mit allen sieben Primitivarten, Rahmen und Schriftfeld. */
function allPrimitivesA4(): { snapshot: DocumentSnapshot; pageId: string } {
  const empty = buildEmptySnapshot({ sessionId: 'prims' });
  const pageId = '00000000-0000-4000-8000-0000000000a4';
  const G = BuiltinIds.layers.graphics;
  const base = (n: number, layerId: string = G) => ({
    id: `00000000-0000-4000-8000-00000000b${String(n).padStart(3, '0')}`,
    pageId,
    layerId,
    z: n,
  });
  const by = { color: null, width: null, lineType: null };
  const objects: PageObject[] = [
    {
      ...base(1),
      kind: 'line',
      start: { x: 2500, y: 2500 },
      end: { x: 8000, y: 4000 },
      stroke: by,
    },
    {
      ...base(2),
      kind: 'polyline',
      points: [
        { x: 9000, y: 2500 },
        { x: 11_000, y: 4000 },
        { x: 13_000, y: 2500 },
      ],
      closed: false,
      stroke: { color: '#006400', width: 35, lineType: 'dashed' },
      fill: null,
    },
    {
      ...base(3),
      kind: 'rectangle',
      origin: { x: 2500, y: 6000 },
      width: 4000,
      height: 2500,
      stroke: by,
      fill: '#cce5ff',
    },
    {
      ...base(4),
      kind: 'circle',
      center: { x: 10_000, y: 7200 },
      radius: 1500,
      stroke: by,
      fill: null,
    },
    {
      ...base(5),
      kind: 'arc',
      center: { x: 15_500, y: 7200 },
      radius: 1500,
      startAngle: 315_000,
      sweepAngle: 270_000,
      stroke: by,
    },
    {
      ...base(6, BuiltinIds.layers.text),
      kind: 'text',
      position: { x: 2500, y: 11_000 },
      content: 'Prüfstand 24 V\nZweite Zeile',
      height: 500,
      rotation: 0,
      hAlign: 'left',
      vAlign: 'top',
      font: 'standard',
      color: null,
    },
    {
      ...base(7, BuiltinIds.layers.dimensions),
      kind: 'dimension',
      start: { x: 2500, y: 14_000 },
      end: { x: 9500, y: 14_000 },
      orientation: 'horizontal',
      offset: 1500,
      decimals: 1,
      textOverride: null,
      textHeight: 350,
      stroke: by,
    },
  ];
  const page = {
    id: pageId,
    kind: 'schematic' as const,
    functionNodeId: null,
    locationNodeId: null,
    number: 1,
    title: 'Alle Primitive',
    format: 'A4' as const,
    orientation: 'portrait' as const,
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    gridSize: null,
    fieldValues: {},
  };
  return { snapshot: { ...empty, pages: [page], pageObjects: objects }, pageId };
}

describe('Golden-Dateien (Display-Liste JSON + SVG)', () => {
  const golden = buildGoldenDocument();
  const state = stateOf(golden);
  const cases: [string, string][] = [
    ['page-schematic-a3', pageIdBy(golden, 'A3')],
    ['page-cover-a4', pageIdBy(golden, 'A4')],
  ];
  for (const [name, id] of cases) {
    it(name, () => {
      const list = buildPageDisplayList(id, sceneContext(state));
      expectGolden(`${name}.displaylist.json`, displayListToJson(list));
      expectGolden(`${name}.svg`, displayListToSvg(list));
    });
  }

  it('page-primitives-a4 (alle sieben Objektarten, Rahmen, Schriftfeld)', () => {
    const { snapshot, pageId } = allPrimitivesA4();
    const list = buildPageDisplayList(pageId, sceneContext(stateOf(snapshot)));
    const ops = new Set(list.items.flatMap((i) => i.commands.map((c) => c.op)));
    expect([...ops].sort()).toEqual(['arc', 'circle', 'line', 'polyline', 'rect', 'text']);
    expectGolden('page-primitives-a4.displaylist.json', displayListToJson(list));
    expectGolden('page-primitives-a4.svg', displayListToSvg(list));
  });

  it('Aufruf nach Neuaufbau des Zustands liefert dasselbe SVG', () => {
    const id = pageIdBy(golden, 'A3');
    const a = displayListToSvg(buildPageDisplayList(id, sceneContext(state)));
    const b = displayListToSvg(
      buildPageDisplayList(id, sceneContext(stateOf(buildGoldenDocument()))),
    );
    expect(a).toBe(b);
  });
});
