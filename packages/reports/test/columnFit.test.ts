import {
  approximateTextMetrics,
  resolveArticleUsages,
  type ReportPageLayout,
  type ReportSettings,
  type ReportTable,
} from '@ecad/core';
import { buildGoldenCabinet } from '@ecad/core/test-support';
import { describe, expect, it } from 'vitest';
import {
  buildCabinetDuctList,
  buildCabinetWiringList,
  createReportBuildContext,
  formatReportTable,
  layoutReportPages,
  reportColumns,
  reportTableToCsv,
  reportTableToXlsx,
  reportText,
} from '../src/index';
import { isValueText } from '../src/columnFit';
import { layoutTemplateTable } from '../src/layout';
import { wrapText } from '../src/wrap';
import { stateOf } from './foerderband';
import { layoutContext } from './helpers';

const a4: ReportSettings = { pageFormat: 'A4', orientation: 'portrait', templateId: null };

/** Stücklistentabelle mit vorgegebenen Werten; alle Spalten außer den genannten bleiben leer. */
function bom(cells: Readonly<Record<string, string>>): ReportTable {
  const columns = reportColumns('billOfMaterials', 'de').filter((c) => c.key !== 'group');
  return {
    kind: 'billOfMaterials',
    language: 'de',
    title: 'Stückliste',
    columns,
    groups: [
      {
        key: '',
        title: '',
        rows: [{ kind: 'data', cells: columns.map((c) => cells[c.key] ?? '') }],
      },
    ],
  };
}

const textsOf = (pages: readonly ReportPageLayout[]) =>
  pages.flatMap((p) => p.graphics.flatMap((g) => (g.kind === 'text' ? [g] : [])));

const factor = (t: { text: string; height: number; maxWidth: number | null }): number =>
  t.maxWidth === null
    ? 1
    : t.maxWidth / approximateTextMetrics.measureLine(t.text, t.height, 'standard');

/** Senkrechte Linien der Tabelle: die Spaltengrenzen. */
const columnLines = (pages: readonly ReportPageLayout[]) =>
  pages[0]?.graphics.flatMap((g) => (g.kind === 'line' && g.x1 === g.x2 ? [g.x1] : [])) ?? [];

describe('Werte und Kennzeichen bleiben ganz (ADR 0077, Nachtrag)', () => {
  const values = {
    quantity: '12345,678',
    unitPrice: '14670,00',
    totalPrice: '1234567,89',
    devices: '=A1+S1-K1000, =A1+S1-K1001',
    description: 'Schütz mit einer recht langen Beschreibung für die schmale Spalte',
  };

  it('Beträge und Mengen in einer Zeile, Textspalten geben Breite ab', () => {
    const texts = textsOf(layoutReportPages(bom(values), layoutContext(a4)));
    for (const value of [values.quantity, values.unitPrice, values.totalPrice]) {
      const found = texts.filter((t) => t.text === value);
      expect(found, value).toHaveLength(1);
      expect(factor(found[0] ?? { text: value, height: 250, maxWidth: 1 })).toBeGreaterThanOrEqual(
        0.75,
      );
    }
    const all = texts.map((t) => t.text).join(' ');
    for (const code of ['=A1+S1-K1000,', '=A1+S1-K1001']) expect(all).toContain(code);
  });

  it('die Tabellenbreite bleibt, ohne Bedarf auch jede Spaltengrenze', () => {
    const wide = columnLines(layoutReportPages(bom(values), layoutContext(a4)));
    const plain = columnLines(layoutReportPages(bom({ quantity: '1' }), layoutContext(a4)));
    expect(wide).toHaveLength(plain.length);
    expect(wide).not.toEqual(plain);
    const short = columnLines(layoutReportPages(bom({ quantity: '2' }), layoutContext(a4)));
    expect(short).toEqual(plain);
  });

  it('reicht der Platz nicht, wird gestaucht, aber nie getrennt', () => {
    const huge = '1'.repeat(200);
    const texts = textsOf(layoutReportPages(bom({ totalPrice: huge }), layoutContext(a4)));
    const found = texts.filter((t) => t.text === huge);
    expect(found).toHaveLength(1);
    expect(found[0]?.maxWidth).toBeGreaterThan(0);
  });
});

describe('Fußzeilen zu den Annahmen', () => {
  const state = stateOf(buildGoldenCabinet().snapshot);
  const context = {
    ...createReportBuildContext(state),
    usages: resolveArticleUsages(state),
  };
  const fmt = { language: 'de', decimalSeparator: ',' } as const;
  const cases = [
    ['Verdrahtungsliste', buildCabinetWiringList(context), 'assumptions.wireLength'],
    ['Kanalbelegung', buildCabinetDuctList(context), 'assumptions.ductFill'],
  ] as const;

  it.each(cases)('%s: unter der Tabelle auf jeder Seite, nicht in CSV/XLSX', (_n, model, key) => {
    const table = formatReportTable(model, fmt);
    const footer = reportText('de', key);
    const pages = layoutTemplateTable(table, layoutContext(a4, state));
    for (const page of pages) {
      const last = page.graphics.at(-1);
      expect(last).toMatchObject({ kind: 'text', text: footer });
      // Alles andere endet darüber.
      const y = last?.kind === 'text' ? last.y : 0;
      for (const g of page.graphics.slice(0, -1)) {
        expect(g.kind === 'text' ? g.y : g.kind === 'line' ? g.y2 : g.y + g.height).toBeLessThan(y);
      }
    }
    expect(JSON.stringify(reportTableToCsv(table))).not.toContain('Annahme');
    expect(JSON.stringify(reportTableToXlsx(table))).not.toContain('Annahme');
  });
});

describe('Wert mit Einheit (ADR 0077, Nachtrag)', () => {
  it.each([
    '1,5 mm²',
    '12,5 kg',
    '3 Stück',
    '1 234,56',
    '2025-12-28',
    '40 × 60 mm',
    '1,5–2,5 mm²',
    '230 V',
    '-25 °C',
  ])('%s bleibt auch in schmalster Spalte eine Zeile', (value) => {
    expect(isValueText(value)).toBe(true);
    const texts = textsOf(layoutReportPages(bom({ position: value }), layoutContext(a4)));
    expect(texts.filter((t) => t.text === value)).toHaveLength(1);
  });

  it.each(['-K1', 'BWS-HALT-3', '3 x BWS-LED-24', 'Motor 3', '4x0,75 geschirmt'])(
    '%s ist kein Wert',
    (text) => {
      expect(isValueText(text)).toBe(false);
    },
  );

  it('im laufenden Text bleibt die Einheit bei der Zahl', () => {
    const text = 'Leitung mit Querschnitt 1,5 mm² und 12,5 kg Gewicht, Länge 1 234,56 m';
    for (let budget = 700; budget <= 4000; budget += 50) {
      const lines = wrapText(approximateTextMetrics, text, budget, 250);
      for (const unit of ['1,5 mm²', '12,5 kg', '1 234,56']) {
        // Sobald die Gruppe selbst in eine Zeile passt, steht sie in einer.
        if (approximateTextMetrics.measureLine(unit, 250, 'standard') * 3 > budget * 4) continue;
        expect(
          lines.some((l) => l.includes(unit)),
          `${unit} bei ${String(budget)}`,
        ).toBe(true);
      }
    }
  });
});
