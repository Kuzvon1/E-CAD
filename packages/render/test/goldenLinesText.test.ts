import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DocumentSnapshot, DrawCommand, PageObject } from '@ecad/core';
import { BuiltinIds, LineTypePatterns, LineTypes, TextHAligns, TextVAligns } from '@ecad/core';
import { buildEmptySnapshot } from '@ecad/core/test-support';
import { buildPageDisplayList, displayListToJson, displayListToSvg } from '../src/index';
import { sceneContext, stateOf } from './helpers';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'golden');
const update = process.env['ECAD_UPDATE_GOLDEN'] === '1';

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

const pageId = '00000000-0000-4000-8000-0000000000b1';
let counter = 0;
const base = (layerId: string = BuiltinIds.layers.graphics) => {
  counter += 1;
  return {
    id: `00000000-0000-4000-8000-00000000c${String(counter).padStart(3, '0')}`,
    pageId,
    layerId,
    z: counter,
  };
};

/** A4 quer ohne Vorlage: je Linienart Linie, Polylinie, Rechteck, Kreis und Bogen; 12 Textausrichtungen in 3 Drehungen. */
function build(): { snapshot: DocumentSnapshot; objects: PageObject[] } {
  counter = 0;
  const objects: PageObject[] = [];
  LineTypes.forEach((lineType, row) => {
    const y = 2000 + row * 2200;
    const stroke = { color: null, width: 50, lineType };
    objects.push({ ...base(), kind: 'line', start: { x: 1500, y }, end: { x: 6500, y }, stroke });
    objects.push({
      ...base(),
      kind: 'polyline',
      points: [
        { x: 7500, y },
        { x: 8500, y: y + 1200 },
        { x: 9500, y },
        { x: 10_500, y: y + 1200 },
      ],
      closed: false,
      stroke,
      fill: null,
    });
    objects.push({
      ...base(),
      kind: 'rectangle',
      origin: { x: 11_500, y },
      width: 3000,
      height: 1200,
      stroke,
      fill: null,
    });
    objects.push({
      ...base(),
      kind: 'circle',
      center: { x: 17_000, y: y + 600 },
      radius: 600,
      stroke,
      fill: null,
    });
    objects.push({
      ...base(),
      kind: 'arc',
      center: { x: 19_500, y: y + 600 },
      radius: 700,
      startAngle: 0,
      sweepAngle: 270_000,
      stroke,
    });
  });
  const rotations = [0, 90_000, 45_000];
  rotations.forEach((rotation, col) => {
    TextHAligns.forEach((hAlign, i) => {
      TextVAligns.forEach((vAlign, j) => {
        const x = 24_000 + col * 5200 + i * 1600;
        const y = 3000 + j * 3000;
        objects.push({
          ...base(BuiltinIds.layers.text),
          kind: 'text',
          position: { x, y },
          content: j === 3 ? 'Zeile 1\nZeile 2' : `${hAlign[0]}${vAlign[0]}`,
          height: 350,
          rotation,
          hAlign,
          vAlign,
          font: 'standard',
          color: null,
        });
        // Bezugspunkt als kleines Kreuz sichtbar machen
        objects.push({
          ...base(),
          kind: 'line',
          start: { x: x - 100, y },
          end: { x: x + 100, y },
          stroke: { color: '#ff0000', width: 10, lineType: 'solid' },
        });
        objects.push({
          ...base(),
          kind: 'line',
          start: { x, y: y - 100 },
          end: { x, y: y + 100 },
          stroke: { color: '#ff0000', width: 10, lineType: 'solid' },
        });
      });
    });
  });
  const page = {
    id: pageId,
    kind: 'schematic' as const,
    functionNodeId: null,
    locationNodeId: null,
    number: 1,
    title: 'Linien und Text',
    format: 'A4' as const,
    orientation: 'landscape' as const,
    templateId: null,
    gridSize: null,
    fieldValues: {},
  };
  return {
    snapshot: { ...buildEmptySnapshot({ sessionId: 'lt' }), pages: [page], pageObjects: objects },
    objects,
  };
}

type TextCommand = Extract<DrawCommand, { op: 'text' }>;
const isText = (c: DrawCommand): c is TextCommand => c.op === 'text';

describe('Golden: Linienarten und Textausrichtungen', () => {
  const { snapshot } = build();
  const list = buildPageDisplayList(pageId, sceneContext(stateOf(snapshot)));

  it('Golden-Dateien (Display-Liste JSON und SVG) sind stabil', () => {
    expectGolden('lines-text-a4.displaylist.json', displayListToJson(list));
    expectGolden('lines-text-a4.svg', displayListToSvg(list));
  });

  it('alle Linienarten kommen mit Linienbreite 50 vor, auf allen fünf Objektarten', () => {
    const strokes = list.items.flatMap((i) =>
      i.commands.flatMap((c) =>
        'stroke' in c && c.stroke?.width === 50 ? [c.stroke.lineType] : [],
      ),
    );
    for (const t of LineTypes) expect(strokes.filter((s) => s === t)).toHaveLength(5);
  });

  it('SVG enthält je Linienart das Strichmuster aus LineTypePatterns (mal Linienbreite) und solid keines', () => {
    const svg = displayListToSvg(list);
    const dashes = new Set(
      [...svg.matchAll(/stroke-width="50"[^>]*?stroke-dasharray="([^"]+)"/g)].map((m) => m[1]),
    );
    const expected = LineTypes.filter((l) => l !== 'solid').map((l) =>
      LineTypePatterns[l].map((v) => String(v * 50)).join(' '),
    );
    expect([...dashes].sort()).toEqual(expected.sort());
    const solidLines = [...svg.matchAll(/<line [^>]*stroke-width="50"[^>]*>/g)].filter(
      (m) => !m[0].includes('stroke-dasharray'),
    );
    expect(solidLines).toHaveLength(1);
  });

  it('12 Ausrichtungen × 3 Drehungen ergeben Textbefehle mit ganzzahligen Werten', () => {
    const texts = list.items.flatMap((i) => i.commands).filter(isText);
    // je Drehung und Ausrichtung: 3 einzeilige Texte und 1 zweizeiliger (vAlign bottom)
    expect(texts.length).toBe(3 * 3 * (3 + 2));
    for (const t of texts) {
      expect(Number.isInteger(t.x) && Number.isInteger(t.y)).toBe(true);
      expect(Number.isInteger(t.rotation)).toBe(true);
    }
    const rotations = [...new Set(texts.map((t) => t.rotation))].sort((a, b) => a - b);
    expect(rotations).toEqual([0, 45_000, 90_000]);
  });

  it('mehrzeiliger Text: die zweite Zeile liegt bei Drehung 0 einen Zeilenabstand (1,5 × Höhe) tiefer', () => {
    const texts = list.items.flatMap((i) => i.commands).filter(isText);
    const first = texts.find((c) => c.rotation === 0 && c.text === 'Zeile 1');
    const second = texts.find((c) => c.rotation === 0 && c.text === 'Zeile 2');
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect((second?.y ?? 0) - (first?.y ?? 0)).toBe(Math.round(350 * 1.5));
  });
});
