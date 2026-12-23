import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeConnectivity, LinePresets } from '@ecad/core';
import { buildPageDisplayList, CommandPainter, displayListToJson, displayListToSvg } from '../src';
import { buildDisciplineProject } from './disciplinePages';
import { nonIntegerNumbers, RecordingContext, sceneContext } from './helpers';

/**
 * M11 T11-1: je eine Seite Übersichtsplan, Fluidplan und Fließbild als Display-Liste und SVG. PDF und DXF
 * derselben Seiten prüft `reports/test/disciplineExport.test.ts`. Aktualisieren mit ECAD_UPDATE_GOLDEN=1.
 */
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

const project = buildDisciplineProject();
const cases = [
  ['page-single-line', project.pages.singleLine, 'singleLine'],
  ['page-fluid', project.pages.fluid, 'fluid'],
  ['page-process', project.pages.process, 'process'],
] as const;

describe('Golden-Seiten der neuen Seitenarten', () => {
  for (const [name, pageId, discipline] of cases) {
    it(`${name}: Display-Liste und SVG`, () => {
      const list = buildPageDisplayList(pageId, sceneContext(project.state, 'print'));
      expect(nonIntegerNumbers(list)).toEqual([]);
      expectGolden(`${name}.displaylist.json`, displayListToJson(list));
      expectGolden(`${name}.svg`, displayListToSvg(list));
    });

    it(`${name}: jede Linienart des Katalogs wird mit ihrer Breite gezeichnet`, () => {
      const list = buildPageDisplayList(pageId, sceneContext(project.state));
      const drawn = new Set(
        list.items.flatMap((item) => {
          const id = item.source.type === 'object' ? item.source.objectId : '';
          if (project.state.pageObjects.get(id)?.kind !== 'wire') return [];
          return item.commands.flatMap((c) =>
            c.op === 'polyline' && c.stroke !== null
              ? [`${c.stroke.lineType}/${String(c.stroke.width)}`]
              : [],
          );
        }),
      );
      const presets = LinePresets.filter((p) => p.discipline === discipline).map(
        (p) => `${p.lineType}/${String(p.width)}`,
      );
      expect(drawn.size).toBeGreaterThan(0);
      for (const d of drawn) expect(presets).toContain(d);
    });

    it(`${name}: Bildexport (Canvas) zeichnet alle Texte`, () => {
      const list = buildPageDisplayList(pageId, sceneContext(project.state, 'print'));
      const ctx = new RecordingContext();
      const painter = new CommandPainter(ctx, {
        camera: { center: { x: 0, y: 0 }, scale: 0.05 },
        viewport: { width: 1600, height: 1200, devicePixelRatio: 1 },
        exactText: true,
      });
      for (const item of list.items) for (const c of item.commands) painter.draw(c);
      painter.flush();
      const texts = list.items.flatMap((i) => i.commands.filter((c) => c.op === 'text'));
      expect(ctx.count('fillText')).toBe(texts.length);
    });
  }

  it('die Linien der neuen Seiten bilden keine Netze', () => {
    const nets = computeConnectivity(project.state).nets;
    expect(nets).toEqual([]);
  });
});
