/**
 * M15, Gesamtabnahme C1 ohne Fenster: der Aufbauplan in wirklicher Größe. Geprüft wird die Geometrie, die an Chromium
 * geht (Papier, Maße im Druckdokument, Faktor), und die eigene PDF-Datei, nachgemessen an der Montagefläche im Maßstab
 * des Aufbauplans. Die Druckdatei aus Chromium misst `e2e/m15-print` nach (100 mm ± 0,1 mm); auf Papier misst der
 * Anwender. Nichts geht an einen Drucker.
 */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createDocumentState, planPrint } from '@ecad/core';
import type { PageDisplayList } from '@ecad/core/contracts';
import { buildGoldenCabinetDocument } from '@ecad/core/test-support';
import { createPdfWriter, measurePrintFile } from '@ecad/io';
import { buildPageDisplayListWith, buildPrintDocument } from '@ecad/render';
import { metrics } from '../../../packages/core/test/textPlacementFixture';
import { value } from './m15MainHelpers';

const state = value(createDocumentState(buildGoldenCabinetDocument()));
const view = [...state.pageObjects.values()].find((o) => o.kind === 'cabinetView');
if (view?.kind !== 'cabinetView') throw new Error('kein Aufbauplan');
const surface = state.cabinetSurfaces.get(view.surfaceId);
if (surface === undefined) throw new Error('keine Montagefläche');

const list: PageDisplayList = buildPageDisplayListWith(
  view.pageId,
  {
    state,
    language: 'de',
    purpose: 'print',
    translate: (key) => key,
    projectInfo: {
      projectId: 'p',
      name: 'Aufbau',
      description: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      modifiedAt: '2026-01-01T00:00:00.000Z',
      createdWithAppVersion: '0.0.0',
    },
  },
  { metrics },
);
const sheet = { width: list.sheetWidth, height: list.sheetHeight };
/** Breite und Höhe der Montagefläche auf dem Blatt (1/100 mm). */
const drawn = { width: surface.width / view.scale, height: surface.height / view.scale };

const font = new Uint8Array(
  readFileSync(new URL('../src/renderer/assets/fonts/NotoSans-Regular.ttf', import.meta.url)),
);

/** Maße `width`/`height` in Millimetern und die `viewBox` des Blatt-SVG eines Druckdokuments. */
function svgOf(html: string) {
  const match = /<svg [^>]*width="([\d.]+)mm" height="([\d.]+)mm" viewBox="0 0 (\d+) (\d+)"/.exec(
    html,
  );
  return match?.slice(1).map(Number) ?? [];
}

describe('C1: Aufbauplan in wirklicher Größe', () => {
  it('Papier in der Größe des Blatts, Faktor 1: ein Millimeter der Liste ist ein Millimeter', () => {
    const [job, more] = planPrint([sheet], { mode: 'actual', paper: 'A4' });
    expect(more).toBeUndefined();
    if (job === undefined) throw new Error('kein Auftrag');
    expect(job.sheets).toEqual([{ index: 0, factor: 1, offsetX: 0, offsetY: 0 }]);
    const html = buildPrintDocument(job, [list]);
    expect(svgOf(html)).toEqual([sheet.width / 100, sheet.height / 100, sheet.width, sheet.height]);
    expect(html).toContain(
      `@page { size: ${String(sheet.width / 100)}mm ${String(sheet.height / 100)}mm; margin: 0; }`,
    );
    expect(html).not.toMatch(/<script/i);
  });

  it('auf A4 verkleinert: ein Faktor für beide Richtungen, nie vergrößert', () => {
    const [job] = planPrint([sheet], { mode: 'fit', paper: 'A4' });
    if (job === undefined) throw new Error('kein Auftrag');
    const factor = job.sheets[0]?.factor ?? 0;
    expect(factor).toBeLessThan(1);
    const [width = 0, height = 0, boxW, boxH] = svgOf(buildPrintDocument(job, [list]));
    expect(width / (sheet.width / 100)).toBeCloseTo(factor, 4);
    expect(height / (sheet.height / 100)).toBeCloseTo(factor, 4);
    expect([boxW, boxH]).toEqual([sheet.width, sheet.height]);
    const [large] = planPrint([{ width: 21_000, height: 29_700 }], { mode: 'fit', paper: 'A0' });
    expect(large?.sheets[0]?.factor).toBe(1);
  });

  it('PDF nachgemessen: Blattmaß und Montagefläche im Maßstab des Aufbauplans', () => {
    expect(drawn.width).toBeGreaterThan(1_000);
    const writer = value(
      createPdfWriter({
        metadata: { title: 'C1', author: '', subject: '', creator: 'x', creationDate: null },
        font: { bytes: font },
        subsetFont: true,
        deflate: null,
      }),
    );
    value(writer.addPage(list));
    const bytes = value(writer.finish([]));
    const [page] = value(
      measurePrintFile(bytes, (data, max) =>
        Uint8Array.from(inflateSync(data, { maxOutputLength: max })),
      ),
    );
    if (page === undefined) throw new Error('keine Seite');
    expect(Math.abs(page.width - sheet.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(page.height - sheet.height)).toBeLessThanOrEqual(1);
    const near = (lengths: number[], wanted: number) =>
      Math.min(Infinity, ...lengths.map((l) => Math.abs(l - wanted)));
    const horizontal = page.lines
      .filter((l) => Math.abs(l.y1 - l.y2) < 1)
      .map((l) => Math.abs(l.x2 - l.x1));
    const vertical = page.lines
      .filter((l) => Math.abs(l.x1 - l.x2) < 1)
      .map((l) => Math.abs(l.y2 - l.y1));
    // 0,1 mm
    expect(near(horizontal, drawn.width)).toBeLessThanOrEqual(10);
    expect(near(vertical, drawn.height)).toBeLessThanOrEqual(10);
  });
});
