import { describe, expect, it } from 'vitest';
import {
  ReportKinds,
  ReportTextRotations,
  type AnyReportKind,
  type ReportTemplateBody,
  type ReportGraphic,
  type ReportTable,
} from '@ecad/core';
import { serializeCsv } from '@ecad/io';
import {
  ArticleReportColumnDefaults,
  applyReportTemplate,
  buildCablePlan,
  buildConnectionList,
  buildTerminalPlan,
  connectionText,
  createReportBuildContext,
  formatReportTable,
  getBuiltinReportTemplate,
  layoutReportPages,
  layoutTemplateTable,
  reportColumnKeysOf,
  reportColumns,
  ReportGroupColumnKeys,
  ReportTemplateCapabilities,
  reportTableToCsv,
  reportValueKindOf,
} from '../src/index';
import { foerderbandContext } from './foerderband';
import {
  emptyState,
  expectGoldenPages,
  expectGoldenText,
  layoutContext,
  tableToJson,
} from './helpers';
import {
  foerderbandCablePlan,
  foerderbandTerminalPlan,
  layoutTerminalPlan,
  syntheticConnectionList,
} from './synthetic';
import { syntheticBomTable } from './templateFixtures';

const de = { language: 'de', decimalSeparator: ',' } as const;
const allKinds = Object.keys(ReportTemplateCapabilities) as AnyReportKind[];

const withBody = (kind: AnyReportKind, patch: Partial<ReportTemplateBody>): ReportTemplateBody => ({
  ...getBuiltinReportTemplate(kind, 'de'),
  ...patch,
});

const col = (key: string, visible = true, header = '', width: number | null = null) => ({
  key,
  visible,
  width,
  header,
});

const m5Tables = (): { name: string; table: ReportTable }[] => {
  const ctx = foerderbandContext();
  return [
    { name: 'terminalPlan', table: formatReportTable(buildTerminalPlan(ctx), de) },
    { name: 'cablePlan', table: formatReportTable(buildCablePlan(ctx), de) },
    { name: 'connectionList', table: formatReportTable(buildConnectionList(ctx), de) },
    { name: 'terminalPlan synthetisch', table: formatReportTable(layoutTerminalPlan(), de) },
    { name: 'terminalPlan Förderband', table: formatReportTable(foerderbandTerminalPlan(), de) },
    { name: 'cablePlan Förderband', table: formatReportTable(foerderbandCablePlan(), de) },
    {
      name: 'connectionList synthetisch',
      table: formatReportTable(syntheticConnectionList(60), de),
    },
  ];
};

describe('Katalog und Fähigkeiten (T5a)', () => {
  it('jede Fähigkeit nennt nur vorhandene Spalten, jede Spalte hat Kopftext de/en und Vorgabe', () => {
    for (const kind of allKinds) {
      const keys = reportColumnKeysOf(kind);
      const c = ReportTemplateCapabilities[kind];
      for (const k of [...c.groupable, ...c.sortable, ...c.summable]) expect(keys).toContain(k);
      for (const language of ['de', 'en'] as const) {
        const cols = reportColumns(kind, language);
        expect(cols.map((x) => x.key)).toEqual([...keys]);
        for (const x of cols) expect(x.header, `${kind}.${x.key}`).not.toMatch(/^columns\./);
      }
      const group = ReportGroupColumnKeys[kind];
      if (group !== null) expect(keys[0]).toBe(group);
    }
  });

  it('Standardspalten der M6-Arten ergeben 375 mm (ohne Gruppenspalte)', () => {
    for (const kind of ['billOfMaterials', 'deviceList', 'tableOfContents'] as const) {
      const template = getBuiltinReportTemplate(kind, 'de');
      const visible = new Set(template.columns.filter((c) => c.visible).map((c) => c.key));
      const widths = reportColumns(kind, 'de')
        .filter((c) => visible.has(c.key) && c.key !== ReportGroupColumnKeys[kind])
        .reduce((s, c) => s + c.width, 0);
      expect(widths, kind).toBe(37_500);
    }
    expect(Object.keys(ArticleReportColumnDefaults)).toHaveLength(4);
  });

  it('Titel, Kürzel und Warnungen der neuen Arten in beiden Sprachen', () => {
    const titles = allKinds.map((k) => formatTitle(k, 'de'));
    expect(titles).toEqual([
      'Klemmenplan|KLP',
      'Kabelplan|KBP',
      'Verbindungsliste|VBL',
      'Stückliste|STL',
      'Betriebsmittelliste|BML',
      'Inhaltsverzeichnis|IHV',
      'Deckblatt|DB',
      'SPS-Belegungsliste|SPS',
      'Adressübersicht|ADR',
      'Busteilnehmer|BUS',
      'Verdrahtungsliste|VDL',
      'Beschriftungsliste|BSL',
      'Kanalbelegung|KBL',
      'Revisionsliste|REV',
      'Revisionsvergleich|VGL',
    ]);
    expect(allKinds.map((k) => formatTitle(k, 'en')).every((t) => !t.includes('titles.'))).toBe(
      true,
    );
  });

  it('Wertarten: Zahlenspalten sind benannt', () => {
    expect(reportValueKindOf('billOfMaterials', 'totalPrice')).toBe('money');
    expect(reportValueKindOf('billOfMaterials', 'quantity')).toBe('quantity');
    expect(reportValueKindOf('cablePlan', 'crossSection')).toBe('crossSection');
    expect(reportValueKindOf('cablePlan', 'cable')).toBe('text');
  });
});

import { reportText } from '../src/index';
function formatTitle(kind: AnyReportKind, language: 'de' | 'en'): string {
  return `${reportText(language, `titles.${kind}`)}|${reportText(language, `abbreviations.${kind}`)}`;
}

describe('ReportRow.values der M5-Tabellen', () => {
  it('Länge gleich cells, Zahlen als Zahlen, Text als Zelltext', () => {
    for (const { name, table } of m5Tables()) {
      for (const group of table.groups) {
        for (const row of group.rows) {
          if (row.kind === 'warning') {
            expect(row.values, name).toBeUndefined();
            continue;
          }
          expect(row.values, name).toHaveLength(row.cells.length);
        }
      }
    }
    const t = formatReportTable(foerderbandTerminalPlan(), de);
    const first = t.groups[0]?.rows[0];
    expect(first?.values?.[1]).toBe(1); // position
    expect(first?.values?.[4]).toBe(1); // level
    const c = formatReportTable(foerderbandCablePlan(), de).groups[0]?.rows[0];
    expect(c?.values?.[2]).toBe(1);
    expect(c?.values?.[4]).toBe(1500); // Querschnitt in 1/1000 mm²
    expect(c?.cells[4]).toBe('1,5');
  });
});

describe('applyReportTemplate: Standardvorlage = Eingabe', () => {
  it('M5-Tabellen bleiben unverändert (auch CSV-Bytes)', () => {
    for (const { name, table } of m5Tables()) {
      const out = applyReportTemplate(table, getBuiltinReportTemplate(table.kind, 'de'));
      expect(out, name).toEqual(table);
      const a = serializeCsv(reportTableToCsv(out), 'excelDe');
      const b = serializeCsv(reportTableToCsv(table), 'excelDe');
      expect(a).toEqual(b);
    }
  });

  it('Vorlage anderer Art wird abgelehnt', () => {
    const { table } = m5Tables()[0] as { table: ReportTable };
    expect(() => applyReportTemplate(table, getBuiltinReportTemplate('cablePlan', 'de'))).toThrow(
      /cablePlan/,
    );
  });
});

const positions = (table: ReportTable, index = 1): (number | null)[] =>
  table.groups.flatMap((g) =>
    g.rows
      .filter((r) => r.kind === 'data')
      .map((r) => (r.values?.[index] as number | undefined) ?? null),
  );

describe('applyReportTemplate: Filter, Sortierung, Spalten (M5-Tabellen)', () => {
  const table = formatReportTable(layoutTerminalPlan(), de);

  it('Filter greaterThan auf Zahlenspalte, Warnzeilen bleiben, leere Gruppen entfallen', () => {
    const out = applyReportTemplate(
      table,
      withBody('terminalPlan', {
        filters: [{ column: 'position', operator: 'greaterThan', value: '40' }],
      }),
    );
    expect(positions(out).every((p) => (p ?? 0) > 40)).toBe(true);
    expect(positions(out).length).toBeGreaterThan(0);
    const warnings = (t: ReportTable): number =>
      t.groups.flatMap((g) => g.rows).filter((r) => r.kind === 'warning').length;
    expect(warnings(out)).toBe(warnings(table));
    expect(out.groups.length).toBeGreaterThan(0);
  });

  it('Filter ohne Groß-/Kleinschreibung und mit Umlauten; UND-Verknüpfung', () => {
    const out = applyReportTemplate(
      table,
      withBody('terminalPlan', {
        filters: [
          { column: 'type', operator: 'contains', value: 'SCHUTZLEITER' },
          { column: 'position', operator: 'lessThan', value: '30' },
        ],
      }),
    );
    expect(positions(out)).toEqual([11, 21, 1]); // 3. Leiste: PE, Schutzleiterklemme 4 mm²
    const notEmpty = applyReportTemplate(
      table,
      withBody('terminalPlan', {
        filters: [{ column: 'bridge', operator: 'isNotEmpty', value: '' }],
      }),
    );
    expect(positions(notEmpty)).toEqual([2, 3, 4, 5]);
    const equalsNumber = applyReportTemplate(
      table,
      withBody('terminalPlan', {
        filters: [{ column: 'position', operator: 'equals', value: '7' }],
      }),
    );
    expect(positions(equalsNumber)).toEqual([7]);
  });

  it('Sortierung absteigend je Gruppe stabil, Warnzeilen am Gruppenende', () => {
    const out = applyReportTemplate(
      table,
      withBody('terminalPlan', { sort: [{ column: 'position', direction: 'desc' }] }),
    );
    const group = out.groups[0];
    const data = group?.rows.filter((r) => r.kind !== 'warning') ?? [];
    const pos = data.map((r) => r.values?.[1] as number);
    expect(pos).toEqual([...pos].sort((a, b) => b - a));
    expect(group?.rows.at(-1)?.kind).toBe('warning');
    expect(group?.rows.at(-2)?.kind).toBe('warning');
  });

  it('natürliche Sortierung nach Text und zweiter Schlüssel', () => {
    const out = applyReportTemplate(
      table,
      withBody('terminalPlan', {
        sort: [
          { column: 'type', direction: 'asc' },
          { column: 'position', direction: 'desc' },
        ],
      }),
    );
    const rows = out.groups[0]?.rows.filter((r) => r.kind !== 'warning') ?? [];
    // Leere Typen (Zubehör) stehen zuletzt, davor Durchgangsklemmen vor Schutzleiterklemmen.
    const types = rows.map((r) => r.cells[5]);
    expect(types[0]).toBe('Durchgangsklemme 2,5 mm²');
    expect(types.at(-1)).toBe('');
    const firstProtective = types.indexOf('Schutzleiterklemme 2,5 mm²');
    expect(types.slice(0, firstProtective).every((t) => t === 'Durchgangsklemme 2,5 mm²')).toBe(
      true,
    );
  });

  it('Spalten ausblenden, umordnen, Kopf und Breite; Warnzeilentext bleibt sichtbar', () => {
    const out = applyReportTemplate(
      table,
      withBody('terminalPlan', {
        columns: [
          col('terminal', true, 'Nr.', 1_500),
          col('strip', true),
          col('position', false),
          col('internalTarget', true),
          col('doesNotExist', true),
        ],
      }),
    );
    expect(out.columns.map((c) => [c.key, c.header, c.width])).toEqual([
      ['terminal', 'Nr.', 1_500],
      ['strip', 'Klemmenleiste', 4_000],
      ['internalTarget', 'Ziel intern', 5_400],
    ]);
    const warning = out.groups[0]?.rows.find((r) => r.kind === 'warning');
    // Text in der ersten sichtbaren Spalte außerhalb der Gruppenspalte (hier „Klemme“)
    expect(warning?.cells).toEqual(['Kennzeichen -X1 mehrfach vergeben', '=A1+S1-X1', '']);
    for (const g of out.groups) for (const r of g.rows) expect(r.cells).toHaveLength(3);
    const csv = reportTableToCsv(out);
    expect(csv.header).toEqual(['Nr.', 'Klemmenleiste', 'Ziel intern']);
  });

  it('keine sichtbare Spalte: alle Spalten (nie leere Tabelle)', () => {
    const out = applyReportTemplate(
      table,
      withBody('terminalPlan', { columns: [col('terminal', false)] }),
    );
    expect(out.columns).toHaveLength(13);
  });

  it('Gruppierung nach Spalte: Gruppen natürlich sortiert, Hinweise am Ende', () => {
    const out = applyReportTemplate(
      table,
      withBody('terminalPlan', { groupBy: 'type', newPagePerGroup: false }),
    );
    expect(out.groups.map((g) => g.title)).toEqual([
      'Durchgangsklemme 2,5 mm²',
      'Schutzleiterklemme 2,5 mm²',
      'Schutzleiterklemme 4 mm²',
      'Ohne Zuordnung',
      'Hinweise',
    ]);
    const hints = out.groups.at(-1);
    expect(hints?.rows.map((r) => r.kind)).toEqual(['warning', 'warning', 'warning']);
    const total = out.groups.flatMap((g) => g.rows).length;
    expect(total).toBe(table.groups.flatMap((g) => g.rows).length);
  });
});

describe('applyReportTemplate: Stückliste, Gruppierung, Summen', () => {
  const bom = syntheticBomTable();

  it('Standardvorlage: Gruppenspalte, Warengruppe und ECLASS ausgeblendet; Summe je Gruppe und Gesamt', () => {
    const out = applyReportTemplate(bom, getBuiltinReportTemplate('billOfMaterials', 'de'));
    expect(out.columns.map((c) => c.header)).toEqual([
      'Pos.',
      'Menge',
      'Einheit',
      'Hersteller',
      'Bestellnummer',
      'Typ',
      'Bezeichnung',
      'Einzelpreis',
      'Gesamtpreis',
      'Betriebsmittel',
    ]);
    const csv = reportTableToCsv(out).rows;
    const sums = csv.filter(
      (r) => (r[0] ?? '').startsWith('Summe') || (r[0] ?? '').startsWith('Gesamt'),
    );
    expect(sums.map((r) => [r[0], r[8]])).toEqual([
      ['Summe EUR', '34,99'],
      ['Summe EUR', '23,13'],
      ['Summe USD', '20,00'],
      ['Gesamt EUR', '58,12'],
      ['Gesamt USD', '20,00'],
    ]);
    // Reihenfolge (T2-Golden): Daten, Warnzeile, Summenzeilen; Gesamtsumme am Ende der letzten Gruppe
    const g2 = out.groups[1]?.rows.map((r) => r.kind);
    expect(g2).toEqual(['data', 'data', 'data', 'warning', 'sum', 'sum', 'sum', 'sum']);
    const sumRow = out.groups[0]?.rows.find((r) => r.kind === 'sum');
    expect(sumRow?.values?.[8]).toEqual({ amount: 349_900, currency: 'EUR' });
  });

  it('Summenzeilen mit Mengensumme (1/1000) und englischem Dezimalpunkt', () => {
    const out = applyReportTemplate(
      bom,
      withBody('billOfMaterials', { sums: ['quantity', 'totalPrice'] }),
      { decimalSeparator: '.' },
    );
    const first = out.groups[0]?.rows.find((r) => r.kind === 'sum');
    // Etikett steht in der ersten Spalte, die nicht summiert wird (Pos.).
    expect(first?.cells.slice(0, 2)).toEqual(['Summe EUR', '3']);
    expect(first?.cells[8]).toBe('34.99');
    const second = out.groups[1]?.rows.filter((r) => r.kind === 'sum');
    expect(second?.[0]?.cells.slice(0, 2)).toEqual(['Summe EUR', '17.5']);
    expect(second?.[1]?.cells.slice(0, 2)).toEqual(['Summe USD', '']);
  });

  it('nicht summierbare Spalte wird nicht summiert; ohne Summen keine Summenzeilen', () => {
    const none = applyReportTemplate(bom, withBody('billOfMaterials', { sums: [] }));
    expect(none.groups.flatMap((g) => g.rows).some((r) => r.kind === 'sum')).toBe(false);
    const bad = applyReportTemplate(bom, withBody('billOfMaterials', { sums: ['unitPrice'] }));
    expect(bad.groups.flatMap((g) => g.rows).some((r) => r.kind === 'sum')).toBe(false);
    const hidden = applyReportTemplate(
      bom,
      withBody('billOfMaterials', {
        columns: [col('position'), col('totalPrice', false)],
        sums: ['totalPrice'],
      }),
    );
    expect(hidden.groups.flatMap((g) => g.rows).some((r) => r.kind === 'sum')).toBe(false);
  });

  it('Filter manufacturer equals BWS; Sortierung absteigend nach Gesamtpreis', () => {
    const out = applyReportTemplate(
      bom,
      withBody('billOfMaterials', {
        filters: [{ column: 'manufacturer', operator: 'equals', value: 'bws' }],
        sort: [{ column: 'totalPrice', direction: 'desc' }],
        sums: [],
      }),
    );
    const rows = out.groups.flatMap((g) => g.rows).filter((r) => r.kind === 'data');
    expect(rows.map((r) => r.cells[3])).toEqual(['BWS', 'BWS']);
    expect(rows.map((r) => r.cells[8])).toEqual(['25,00', '20,00']);
    // Gruppe +S1 hat noch die Warnzeile, deshalb bleibt sie bestehen
    expect(out.groups.map((g) => g.key)).toEqual(['+M1', '+S1']);
  });

  it('Filter auf Geldspalte numerisch (Komma), Preis null ohne Treffer', () => {
    const out = applyReportTemplate(
      bom,
      withBody('billOfMaterials', {
        filters: [{ column: 'totalPrice', operator: 'greaterThan', value: '20,5' }],
        sums: [],
      }),
    );
    const rows = out.groups.flatMap((g) => g.rows).filter((r) => r.kind === 'data');
    expect(rows.map((r) => r.cells[1])).toEqual(['2', '12,5']); // Menge der Zeilen mit 25,00 und 23,13
  });

  it('Gruppierung nach Hersteller: je Gruppe Summen, Gesamt, leere Gruppe zuletzt', () => {
    const out = applyReportTemplate(
      bom,
      withBody('billOfMaterials', {
        groupBy: 'manufacturer',
        sort: [{ column: 'position', direction: 'asc' }],
      }),
    );
    expect(out.groups.map((g) => g.title)).toEqual([
      'ABC',
      'BWS',
      'KAB',
      'Ohne Zuordnung',
      'Hinweise',
    ]);
    const bws = out.groups[1]?.rows.filter((r) => r.kind === 'sum').map((r) => r.cells[0]);
    expect(bws).toEqual(['Summe EUR', 'Summe USD']);
    // Mehr als eine Gruppe mit Daten: Gesamt am Ende der letzten Gruppe (Hinweise)
    expect(out.groups.at(-1)?.rows.at(-1)?.cells[0]).toBe('Gesamt USD');
  });

  it('Ergebnis ist deterministisch und verändert die Eingabe nicht', () => {
    const before = JSON.stringify(bom);
    const body = withBody('billOfMaterials', {
      sort: [{ column: 'description', direction: 'asc' }],
    });
    const a = applyReportTemplate(bom, body);
    const b = applyReportTemplate(bom, body);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(bom)).toBe(before);
  });
});

describe('Golden: Stückliste mit Vorlage, CSV und Seitenmodell (T5a)', () => {
  const body = getBuiltinReportTemplate('billOfMaterials', 'de');
  const out = applyReportTemplate(syntheticBomTable(), body);

  it('Tabelle (JSON)', () => {
    expectGoldenText('template.bom-synthetic.table.json', tableToJson(out));
  });

  it('CSV excelDe', () => {
    const r = serializeCsv(reportTableToCsv(out), 'excelDe');
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expectGoldenText('template.bom-synthetic.csv', Buffer.from(r.value).toString('utf8'));
  });

  it('Seitenmodell mit Summenzeilen (Doppellinie), Gruppenspalte nicht gezeichnet', () => {
    const pages = layoutTemplateTable(out, layoutContext(), { newPagePerGroup: false });
    expectGoldenPages('template.bom-synthetic.pages.json', pages);
    const page = pages[0];
    expect(page?.reportKind).toBe('billOfMaterials');
    expect(page?.designation).toBe('STL/1');
    const texts =
      page?.graphics.filter(
        (g): g is Extract<ReportGraphic, { kind: 'text' }> => g.kind === 'text',
      ) ?? [];
    // Die Positionsspalte ist schmal: die Beschriftung der Summen wird umbrochen (ADR 0077).
    expect(texts.filter((t) => t.text === 'Summe')).toHaveLength(3);
    expect(texts.filter((t) => t.text === 'Gesamt')).toHaveLength(2);
    expect(texts.filter((t) => t.text === 'EUR')).toHaveLength(3);
    expect(texts.filter((t) => t.text === 'USD')).toHaveLength(2);
    expect(texts.every((t) => t.rotation === ReportTextRotations.horizontal)).toBe(true);
    // Doppellinie: je Summenzeile zwei waagerechte Linien im Abstand sumLineGap
    const ys = (page?.graphics ?? [])
      .filter((g) => g.kind === 'line' && g.y1 === g.y2)
      .map((g) => (g.kind === 'line' ? g.y1 : 0));
    const doubled = ys.filter((y) => ys.includes(y + 60));
    expect(doubled.length).toBe(5); // 3 Gruppensummen (EUR; EUR, USD) + 2 Gesamtzeilen (EUR, USD)
  });

  it('mit Gruppenspalte (Gruppierung): Spalte steht im Titel, nicht in der Tabelle', () => {
    const grouped = applyReportTemplate(
      syntheticBomTable(),
      withBody('billOfMaterials', {
        columns: reportColumns('billOfMaterials', 'de').map((c) => col(c.key, c.key !== 'eclass')),
      }),
    );
    expect(grouped.columns[0]?.key).toBe('group');
    const pages = layoutTemplateTable(grouped, layoutContext(), { newPagePerGroup: true });
    expect(pages).toHaveLength(2);
    const headers = pages[0]?.graphics.filter((g) => g.kind === 'text' && g.text === 'Gruppe');
    expect(headers).toHaveLength(0);
    expect(pages.map((p) => p.title)).toEqual(['Stückliste +M1', 'Stückliste +S1']);
  });
});

describe('Seitenlayout: Konstante für den Drehsinn, vereinheitlichte Layoutfunktion', () => {
  it('layoutReportPages = layoutTemplateTable mit Standardwerten (M5)', () => {
    const table = formatReportTable(layoutTerminalPlan(), de);
    expect(layoutReportPages(table, layoutContext())).toEqual(
      layoutTemplateTable(table, layoutContext()),
    );
    expect(ReportTextRotations.verticalUp).toBe(90_000);
  });

  it('Klemmenplan nach Vorlage (absteigend sortiert) layoutbar, Seiten je Leiste', () => {
    const table = formatReportTable(layoutTerminalPlan(), de);
    const out = applyReportTemplate(
      table,
      withBody('terminalPlan', {
        sort: [{ column: 'position', direction: 'desc' }],
        columns: reportColumns('terminalPlan', 'de').map((c) => col(c.key, c.key !== 'path')),
      }),
    );
    const pages = layoutTemplateTable(out, layoutContext(), { newPagePerGroup: true });
    expect(pages.map((p) => p.designation)).toEqual(['KLP/1', 'KLP/2', 'KLP/3', 'KLP/4']);
  });
});

describe('Vereinheitlichte Warnzeilen: Verbindungen als „von – nach“', () => {
  const base = createReportBuildContext(emptyState());
  const stub = (
    connections: unknown[],
    extra: Record<string, unknown> = {},
  ): ReturnType<typeof createReportBuildContext> =>
    ({
      ...base,
      connections: {
        connections,
        coreConflicts: [],
        meshWireIds: [],
        danglingComponents: [],
        ...extra,
      },
    }) as unknown as ReturnType<typeof createReportBuildContext>;
  const wire = (index: number) => ({
    index,
    kind: 'wire',
    from: { type: 'open' },
    to: { type: 'open' },
    pageIds: [],
    cableCoreId: null,
    number: '',
    color: null,
    crossSection: null,
  });

  it('Verbindungsliste: offenes Ende und Aderkonflikt nennen „von – nach“, nie die Position', () => {
    const model = buildConnectionList(
      stub([wire(0), wire(1)], { coreConflicts: [{ connectionIndex: 1, coreIds: [] }] }),
    );
    expect(model.warnings).toEqual([
      { messageKey: 'warnings.openEnd', params: { connection: '? – ?' } },
      { messageKey: 'warnings.openEnd', params: { connection: '? – ?' } },
      { messageKey: 'warnings.coreConflict', params: { connection: '? – ?', cores: '' } },
    ]);
    const table = formatReportTable(model, de);
    expect(table.groups[0]?.rows.at(-1)?.cells[0]).toBe(
      'Aderkonflikt: Verbindung ? – ? über verschiedene Adern ()'.replace('Aderkonflikt: ', ''),
    );
  });

  it('connectionText ist von Position unabhängig', () => {
    const r = {
      endpointText: (e: { type: string }) => (e.type === 'open' ? '' : 'X'),
    };
    const c = { from: { type: 'pin' }, to: { type: 'open' } };
    expect(connectionText(r as never, c as never, {} as never)).toBe('X – ?');
  });
});

describe('getBuiltinReportTemplate', () => {
  it('liefert für jede Art eine gültige Vorlage mit allen Spalten in Katalogreihenfolge', () => {
    for (const kind of allKinds) {
      const t = getBuiltinReportTemplate(kind, 'de');
      expect(t.reportKind).toBe(kind);
      expect(t.columns.map((c) => c.key)).toEqual([...reportColumnKeysOf(kind)]);
      expect(t.coverSheet === null).toBe(kind !== 'coverSheet');
    }
    expect(ReportKinds.every((k) => allKinds.includes(k))).toBe(true);
  });

  it('Stückliste, Betriebsmittelliste, Deckblatt nach Plan', () => {
    const bom = getBuiltinReportTemplate('billOfMaterials', 'de');
    expect(bom.columns.filter((c) => !c.visible).map((c) => c.key)).toEqual([
      'group',
      'category',
      'eclass',
    ]);
    expect(bom.sums).toEqual(['totalPrice']);
    expect(getBuiltinReportTemplate('deviceList', 'de').groupBy).toBe('location');
    const cover = getBuiltinReportTemplate('coverSheet', 'en').coverSheet;
    expect(cover?.fields.map((f) => [f.source, f.label, f.emphasis])).toEqual([
      ['project.name', '', 'title'],
      ['project.description', '', 'normal'],
      ['project.property.customer', 'Customer', 'normal'],
      ['project.property.plant', 'Plant', 'normal'],
      ['project.property.drawnBy', 'Drawn by', 'normal'],
    ]);
  });

  it('M5-Arten: Klemmen-/Kabelplan je Gruppe eine Seite, Verbindungsliste durchlaufend', () => {
    expect(getBuiltinReportTemplate('terminalPlan', 'de').newPagePerGroup).toBe(true);
    expect(getBuiltinReportTemplate('cablePlan', 'de').newPagePerGroup).toBe(true);
    expect(getBuiltinReportTemplate('connectionList', 'de').newPagePerGroup).toBe(false);
  });
});
