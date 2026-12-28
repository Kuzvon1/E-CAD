import { describe, expect, it } from 'vitest';
import {
  approximateTextMetrics,
  BuiltinIds,
  DefaultReportSettings,
  defaultTitleBlockTemplate,
  ReportLayoutConstants,
  ReportPerformanceBudget,
} from '@ecad/core';
import type { ReportGraphic, ReportPageLayout, ReportTable } from '@ecad/core';
import {
  computeReportContentArea,
  distributeColumns,
  fitTextWidth,
  formatReportTable,
  layoutReportPages,
  ReportPageConstants,
  resolveReportTemplate,
} from '../src/index';
import { emptyState, expectGoldenPages, layoutContext } from './helpers';
import { foerderbandCablePlan, layoutTerminalPlan, syntheticConnectionList } from './synthetic';

const de = { language: 'de', decimalSeparator: ',' } as const;
const en = { language: 'en', decimalSeparator: '.' } as const;
const L = ReportLayoutConstants;

const texts = (page: ReportPageLayout): Extract<ReportGraphic, { kind: 'text' }>[] =>
  page.graphics.filter((g): g is Extract<ReportGraphic, { kind: 'text' }> => g.kind === 'text');

/** Allgemeine Invarianten jedes Seitenmodells. */
function checkInvariants(pages: readonly ReportPageLayout[]): void {
  const area = computeReportContentArea('A3', 'landscape', defaultTitleBlockTemplate.definition);
  expect(pages.length).toBeGreaterThan(0);
  pages.forEach((p, i) => {
    expect(p.index).toBe(i + 1);
    expect(p.count).toBe(pages.length);
    for (const g of p.graphics) {
      for (const [k, v] of Object.entries(g)) {
        if (typeof v === 'number') expect(Number.isInteger(v), `${g.kind}.${k} = ${v}`).toBe(true);
      }
      if (g.kind === 'line') {
        for (const x of [g.x1, g.x2]) expect(x >= area.x && x <= area.x + area.width).toBe(true);
        for (const y of [g.y1, g.y2]) expect(y >= area.y && y <= area.bottom).toBe(true);
      }
      if (g.kind === 'rect') {
        expect(g.x).toBeGreaterThanOrEqual(area.x);
        expect(g.y).toBeGreaterThanOrEqual(area.y);
        expect(g.x + g.width).toBeLessThanOrEqual(area.x + area.width);
        expect(g.y + g.height).toBeLessThanOrEqual(area.bottom);
      }
      if (g.kind === 'text') {
        expect(g.text).not.toBe('');
        expect(g.y).toBeLessThan(area.bottom);
      }
    }
  });
}

describe('Zeichenbereich und Hilfsfunktionen', () => {
  it('A3 quer, Standardvorlage: 375 × 211 mm oberhalb des Schriftfelds', () => {
    expect(
      computeReportContentArea('A3', 'landscape', defaultTitleBlockTemplate.definition),
    ).toEqual({ x: 3_000, y: 1_500, width: 37_500, bottom: 22_600 });
  });

  it('A4 hoch ist schmaler, gleich hoch', () => {
    const a = computeReportContentArea('A4', 'portrait', defaultTitleBlockTemplate.definition);
    expect(a.width).toBe(21_000 - 2_500 - 1_000 - 1_000);
    expect(a.bottom).toBe(22_600);
  });

  it('Vorlage: Einstellung, sonst Projektstandard, unbekannt → Standardvorlage', () => {
    const state = emptyState();
    expect(resolveReportTemplate(state, DefaultReportSettings).id).toBe(
      BuiltinIds.defaultTitleBlockTemplate,
    );
    expect(
      resolveReportTemplate(state, { ...DefaultReportSettings, templateId: 'gibt-es-nicht' }).id,
    ).toBe(BuiltinIds.defaultTitleBlockTemplate);
  });

  it('distributeColumns: proportional, ganzzahlig, Summe exakt', () => {
    expect(distributeColumns([1, 1, 1], 100, 1000)).toEqual([100, 433, 767, 1100]);
    expect(distributeColumns([2, 1], 0, 300)).toEqual([0, 200, 300]);
    expect(distributeColumns([0, 0], 0, 10)).toEqual([0, 5, 10]);
  });

  it('fitTextWidth: Reserve 3/4 des Zellenraums', () => {
    // 10 Zeichen × 0,6 × 250 = 1500
    expect(fitTextWidth(approximateTextMetrics, '0123456789', 2000, 250)).toBe(null);
    expect(fitTextWidth(approximateTextMetrics, '0123456789', 1999, 250)).toBe(1499);
    expect(
      ReportPageConstants.textReserveNumerator / ReportPageConstants.textReserveDenominator,
    ).toBe(0.75);
  });
});

describe('layoutReportPages – Golden Seitenmodell (synthetische Tabellen)', () => {
  it('Klemmenplan: Umbruch über mehrere Seiten, Fortsetzung, Warnzeilen, Umlaute, Stauchung', () => {
    const table = formatReportTable(layoutTerminalPlan(), de);
    const pages = layoutReportPages(table, layoutContext());
    checkInvariants(pages);
    expectGoldenPages('synthetic.terminal-plan.pages.json', pages);

    // 1 + 45 + 2 Einträge + 2 Warnungen = 50 Zeilen, 39 je Seite → 2 Seiten; dann -X2, -X9.
    expect(pages.map((p) => p.title)).toEqual([
      'Klemmenplan =A1+S1-X1',
      'Klemmenplan =A1+S1-X1',
      'Klemmenplan =A1+S1-X2',
      'Klemmenplan =A1+S1-X9',
    ]);
    expect(pages.map((p) => p.designation)).toEqual(['KLP/1', 'KLP/2', 'KLP/3', 'KLP/4']);
    const headings = pages.map((p) => texts(p)[0]?.text);
    expect(headings).toEqual([
      'Klemmenleiste =A1+S1-X1 – Einspeisung Hauptschütz äöü ß',
      'Klemmenleiste =A1+S1-X1 – Einspeisung Hauptschütz äöü ß (Fortsetzung)',
      'Klemmenleiste =A1+S1-X2',
      'Klemmenleiste =A1+S1-X9 – Leer',
    ]);
    // Kopfzeile auf jeder Seite
    for (const p of pages) expect(texts(p).some((t) => t.text === 'Ziel intern')).toBe(true);
    // Gruppenspalte steht nicht in den Zeilen
    for (const p of pages) expect(texts(p).some((t) => t.text === 'Klemmenleiste')).toBe(false);
    // Warnzeilen über die ganze Breite
    const last = pages[1];
    if (last === undefined) throw new Error('Seite 2 fehlt');
    const warn = texts(last).filter((t) => t.text.startsWith('Warnung: '));
    expect(warn.map((w) => w.text)).toEqual([
      'Warnung: Kennzeichen -X1 mehrfach vergeben',
      'Warnung: Unbekannte Warnung warnings.gibtEsNicht (a=x, b=2)',
    ]);
    expect(texts(pages[3] ?? last).some((t) => t.text === 'Warnung: Leiste ohne Einträge')).toBe(
      true,
    );
    // Lange Bemerkung umbrochen (Stauchfaktor unter 3/4), nicht gekürzt
    const all = texts(pages[0] ?? last).map((t) => t.text);
    const from = all.findIndex((t) => t.startsWith('Sehr lange Bemerkung'));
    expect(all.slice(from, from + 6).join(' ')).toContain('darf nie abgeschnitten werden');
    // Kurze Texte frei
    expect(texts(pages[0] ?? last).find((t) => t.text === '-W1')?.maxWidth).toBeNull();
  });

  it('Zeilen enden nie unter dem Zeichenbereich und füllen die Seite', () => {
    const table = formatReportTable(layoutTerminalPlan(), de);
    const pages = layoutReportPages(table, layoutContext());
    const first = pages[0];
    if (first === undefined) throw new Error('keine Seite');
    const frame = first.graphics.find((g) => g.kind === 'rect' && g.strokeWidth !== null);
    if (frame?.kind !== 'rect') throw new Error('kein Tabellenrahmen');
    const rows = (frame.height - L.headerRowHeight) / L.rowHeight;
    expect(rows).toBe(39);
    expect(frame.y + frame.height + L.rowHeight).toBeGreaterThan(22_600);
  });

  it('leere Tabelle → eine Hinweisseite', () => {
    const table = formatReportTable({ kind: 'terminalPlan', strips: [] }, de);
    const pages = layoutReportPages(table, layoutContext());
    checkInvariants(pages);
    expectGoldenPages('synthetic.empty.pages.json', pages);
    expect(pages).toHaveLength(1);
    expect(pages[0]?.title).toBe('Klemmenplan');
    expect(pages[0]?.designation).toBe('KLP/1');
    expect(pages[0]?.graphics.map((g) => (g.kind === 'text' ? g.text : g.kind))).toEqual([
      'Keine Daten für diesen Bericht vorhanden.',
    ]);
  });

  it('Verbindungsliste läuft durch (keine Gruppenköpfe), Warnzeile am Ende', () => {
    const table = formatReportTable(syntheticConnectionList(50), de);
    const pages = layoutReportPages(table, layoutContext());
    checkInvariants(pages);
    expectGoldenPages('synthetic.connection-list.pages.json', pages);
    // 51 Zeilen, (21100 − 800) / 500 = 40 je Seite → 2 Seiten
    expect(pages.map((p) => p.designation)).toEqual(['VBL/1', 'VBL/2']);
    expect(pages.every((p) => p.title === 'Verbindungsliste')).toBe(true);
    expect(texts(pages[1] ?? pages[0] ?? ({} as ReportPageLayout)).at(-1)?.text).toBe(
      'Warnung: Verbindung -K1:13 → ? mit offenem Ende',
    );
  });

  it('Verbindungsliste mit Gruppentiteln: Titelzeile über alle Spalten, Fortsetzung', () => {
    const base = formatReportTable(syntheticConnectionList(60), de);
    const group = base.groups[0];
    if (group === undefined) throw new Error('keine Gruppe');
    const table: ReportTable = {
      ...base,
      groups: [
        { key: 'a', title: 'Gruppe Ä', rows: group.rows.slice(0, 30) },
        { key: 'b', title: 'Gruppe Ö', rows: group.rows.slice(30) },
      ],
    };
    const pages = layoutReportPages(table, layoutContext());
    checkInvariants(pages);
    const all = pages.map((p) => texts(p).map((t) => t.text));
    expect(all[0]).toContain('Gruppe Ä');
    expect(all[0]).toContain('Gruppe Ö');
    expect(all[1]?.[0]).toBe('Pos.');
    expect(all[1]).toContain('Gruppe Ö (Fortsetzung)');
  });

  it('Kabelplan englisch (Förderband-Tabelle), eine Seite je Kabel', () => {
    const table = formatReportTable(foerderbandCablePlan(), en);
    const pages = layoutReportPages(table, layoutContext());
    checkInvariants(pages);
    expectGoldenPages('synthetic.cable-plan-en.pages.json', pages);
    expect(pages.map((p) => [p.title, p.designation])).toEqual([
      ['Cable diagram =A1+S1-W1', 'CD/1'],
      ['Cable diagram =A1+S1-W2', 'CD/2'],
      ['Cable diagram =A1+S1-W3', 'CD/3'],
    ]);
    expect(texts(pages[1] ?? pages[0] ?? ({} as ReportPageLayout)).map((t) => t.text)).toContain(
      'Warning: Shield not connected',
    );
  });

  it('Seiteneinstellungen und Vorlage werden übernommen', () => {
    const table = formatReportTable(foerderbandCablePlan(), de);
    const pages = layoutReportPages(
      table,
      layoutContext({ pageFormat: 'A4', orientation: 'portrait', templateId: null }),
    );
    expect(pages[0]?.format).toBe('A4');
    expect(pages[0]?.orientation).toBe('portrait');
    expect(pages[0]?.templateId).toBe(BuiltinIds.defaultTitleBlockTemplate);
    expect(pages[0]?.functionNodeId).toBeNull();
    const frame = pages[0]?.graphics.find((g) => g.kind === 'rect' && g.strokeWidth !== null);
    expect(frame?.kind === 'rect' ? frame.width : 0).toBe(16_500);
  });

  it('deterministisch: zwei Läufe gleich', () => {
    const run = (): string =>
      JSON.stringify(
        layoutReportPages(formatReportTable(layoutTerminalPlan(), de), layoutContext()),
      );
    expect(run()).toBe(run());
  });

  it(`Leistung: Verbindungsliste 5000 Zeilen formatieren + Seiten ≤ ${ReportPerformanceBudget.connectionListMs} ms`, () => {
    const model = syntheticConnectionList(5000);
    const ctx = layoutContext();
    layoutReportPages(formatReportTable(model, de), ctx); // Aufwärmen
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const pages = layoutReportPages(formatReportTable(model, de), ctx);
      times.push(performance.now() - t0);
      expect(pages.length).toBe(126);
    }
    times.sort((a, b) => a - b);
    expect(times[2]).toBeLessThan(ReportPerformanceBudget.connectionListMs);
  });
});

describe('Spaltenköpfe passen ohne Stauchung (Standardvorlage A3 quer)', () => {
  it.each(['terminalPlan', 'cablePlan', 'connectionList'] as const)('%s de/en', (kind) => {
    for (const options of [de, en]) {
      const table: ReportTable = {
        ...formatReportTable(
          kind === 'connectionList'
            ? syntheticConnectionList(1)
            : kind === 'cablePlan'
              ? foerderbandCablePlan()
              : layoutTerminalPlan(),
          options,
        ),
      };
      const page = layoutReportPages(table, layoutContext())[0];
      if (page === undefined) throw new Error('keine Seite');
      const headers = new Set(table.columns.map((c) => c.header));
      const squeezed = texts(page).filter((t) => headers.has(t.text) && t.maxWidth !== null);
      expect(squeezed.map((t) => t.text)).toEqual([]);
    }
  });
});
