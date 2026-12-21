import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DrawCommand, PageDisplayList, ReportGraphic, ReportPageLayout } from '@ecad/core';
import { BuiltinIds } from '@ecad/core';
import { buildEmptySnapshot, buildGoldenTerminalCable } from '@ecad/core/test-support';
import {
  buildPageDisplayList,
  buildReportPageDisplayList,
  displayListToJson,
  displayListToSvg,
  reportPageId,
} from '../src/index';
import { nonIntegerNumbers, projectInfo, sceneContext, stateOf } from './helpers';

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

const text = (
  x: number,
  y: number,
  t: string,
  o: Partial<Extract<ReportGraphic, { kind: 'text' }>> = {},
): ReportGraphic => ({
  kind: 'text',
  x,
  y,
  text: t,
  height: 250,
  hAlign: 'left',
  vAlign: 'middle',
  rotation: 0,
  maxWidth: null,
  ...o,
});
const line = (x1: number, y1: number, x2: number, y2: number): ReportGraphic => ({
  kind: 'line',
  x1,
  y1,
  x2,
  y2,
  width: 18,
});

/** Stückliste, handgeschrieben wie `layoutTemplateTable` sie legt: Kopf, Zeilen, Summenzeile mit Doppellinie. */
function bomPage(overrides?: Partial<ReportPageLayout>): ReportPageLayout {
  const cols = [2000, 6000, 20_000, 26_000, 32_000, 38_000];
  const heads = ['Pos.', 'Menge', 'Bezeichnung', 'Hersteller', 'Einzelpreis', 'Summe'];
  const rows: readonly (readonly string[])[] = [
    ['1', '10', 'Reihenklemme DK 2,5', 'BWS', '1,20 €', '12,00 €'],
    ['2', '2', 'Schütz 3P 9 A', 'BWS', '24,50 €', '49,00 €'],
  ];
  const g: ReportGraphic[] = [
    {
      kind: 'rect',
      x: 2000,
      y: 2000,
      width: 36_000,
      height: 800,
      strokeWidth: 35,
      fill: '#e6e6e6',
    },
  ];
  heads.forEach((h, i) => {
    g.push(text((cols[i] ?? 0) + 100, 2400, h));
  });
  let y = 2800;
  for (const row of rows) {
    y += 500;
    g.push(line(2000, y, 38_000, y));
    row.forEach((c, i) => {
      g.push(
        text(
          (cols[i] ?? 0) + 100,
          y - 250,
          c,
          i >= 4 ? { hAlign: 'right', x: (cols[i + 1] ?? 38_000) - 100 } : {},
        ),
      );
    });
  }
  // Summenzeile: Doppellinie oberhalb
  g.push(line(2000, y + 40, 38_000, y + 40), line(2000, y + 80, 38_000, y + 80));
  y += 500;
  g.push(
    text(cols[3] ?? 0, y - 250, 'Summe'),
    text(37_900, y - 250, '61,00 €', { hAlign: 'right' }),
  );
  return {
    reportKind: 'billOfMaterials',
    index: 1,
    count: 1,
    format: 'A3',
    orientation: 'landscape',
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    title: 'Stückliste',
    designation: 'STL/1',
    functionNodeId: null,
    locationNodeId: null,
    graphics: g,
    definitionId: 'def-bom',
    pageNumbering: { index: 4, count: 9 },
    ...overrides,
  };
}

function coverPage(overrides?: Partial<ReportPageLayout>): ReportPageLayout {
  return {
    reportKind: 'coverSheet',
    index: 1,
    count: 1,
    format: 'A4',
    orientation: 'portrait',
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    title: 'Deckblatt',
    designation: 'DB/1',
    functionNodeId: null,
    locationNodeId: null,
    graphics: [
      text(10_500, 6000, 'Förderband', { hAlign: 'center', height: 900 }),
      text(10_500, 8000, 'Testprojekt', { hAlign: 'center', height: 500 }),
      line(4000, 9000, 17_000, 9000),
      text(10_500, 10_000, 'Stand 2026-12-21', { hAlign: 'center' }),
    ],
    definitionId: 'def-cover',
    pageNumbering: { index: 1, count: 9 },
    ...overrides,
  };
}

const state = stateOf(buildEmptySnapshot({ sessionId: 'm6-report' }));
const ctx = { state, projectInfo, language: 'de' as const, translate: (k: string) => k };

const textsOf = (list: PageDisplayList): string[] =>
  list.items.flatMap((i) =>
    i.commands.flatMap((c: DrawCommand) => (c.op === 'text' ? [c.text] : [])),
  );

describe('Berichtsseiten M6 (T8)', () => {
  it('Golden report-page-bom-synthetic (JSON + SVG)', () => {
    const list = buildReportPageDisplayList(bomPage(), ctx);
    expect(nonIntegerNumbers(list)).toEqual([]);
    expect(displayListToJson(buildReportPageDisplayList(bomPage(), ctx))).toBe(
      displayListToJson(list),
    );
    expect(list.pageId).toBe('report:def-bom:1');
    expectGolden('report-page-bom-synthetic.displaylist.json', displayListToJson(list));
    expectGolden('report-page-bom-synthetic.svg', displayListToSvg(list));
  });

  it('Golden report-page-cover-synthetic (JSON + SVG)', () => {
    const list = buildReportPageDisplayList(coverPage(), ctx);
    expect(nonIntegerNumbers(list)).toEqual([]);
    expect(list.pageId).toBe('report:def-cover:1');
    expectGolden('report-page-cover-synthetic.displaylist.json', displayListToJson(list));
    expectGolden('report-page-cover-synthetic.svg', displayListToSvg(list));
  });

  it('Summenzeile: Doppellinie bleibt als zwei getrennte Linien erhalten', () => {
    const list = buildReportPageDisplayList(bomPage(), ctx);
    const content = list.items.filter((i) => i.source.type === 'report');
    const lines = content.flatMap((i) => i.commands.flatMap((c) => (c.op === 'line' ? [c] : [])));
    const ys = lines.flatMap((c) => (c.x1 === 2000 ? [c.y1] : []));
    expect(ys.filter((y) => y === 3840 || y === 3880)).toHaveLength(2);
  });

  it('pageId: Definition ersetzt die Berichtsart, ohne Definition wie M5', () => {
    expect(reportPageId({ reportKind: 'billOfMaterials', index: 2, definitionId: 'd1' })).toBe(
      'report:d1:2',
    );
    expect(reportPageId({ reportKind: 'billOfMaterials', index: 2 })).toBe(
      'report:billOfMaterials:2',
    );
  });

  it('pageNumbering: Schriftfeld zeigt Blatt x von y im Projekt, ohne Angabe Index im Bericht', () => {
    const withNum = textsOf(buildReportPageDisplayList(bomPage({ index: 2, count: 3 }), ctx));
    const without = textsOf(
      buildReportPageDisplayList(bomPage({ index: 2, count: 3, pageNumbering: undefined }), ctx),
    );
    expect(withNum).not.toEqual(without);
    expect(withNum).toContain('4');
    expect(withNum).toContain('9');
  });
});

describe('Schaltplanseiten: pageNumbering (M6 T8)', () => {
  const { snapshot } = buildGoldenTerminalCable();
  const st = stateOf(snapshot);
  const pageId = snapshot.pages[0]?.id;
  if (pageId === undefined) throw new Error('Seite fehlt');

  it('ohne pageNumbering unverändert, mit pageNumbering abweichende Blattzahlen', () => {
    const base = buildPageDisplayList(pageId, sceneContext(st));
    const same = buildPageDisplayList(pageId, { ...sceneContext(st), pageNumbering: undefined });
    expect(displayListToJson(same)).toBe(displayListToJson(base));
    const numbered = buildPageDisplayList(pageId, {
      ...sceneContext(st),
      pageNumbering: { index: 7, count: 12 },
    });
    expect(textsOf(numbered)).toContain('7');
    expect(textsOf(numbered)).toContain('12');
    expect(displayListToJson(numbered)).not.toBe(displayListToJson(base));
  });
});
