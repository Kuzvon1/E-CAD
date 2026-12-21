import { describe, expect, it } from 'vitest';
import { ArticleLimits, DefaultBomOptions } from '@ecad/core';
import type { DocumentSnapshot, EntityKind } from '@ecad/core';
import { buildGoldenArticleDocument } from '@ecad/core/test-support';
import { serializeCsv } from '@ecad/io';
import {
  applyReportTemplate,
  buildBillOfMaterials,
  buildCoverSheet,
  buildDeviceList,
  buildTableOfContents,
  formatReportTable,
  getBuiltinReportTemplate,
  layoutCoverSheet,
  layoutTemplateTable,
  prepareBomTemplate,
  reportTableToCsv,
} from '../src/index';
import { articleContext, defId, pageSetOf, withDefinitions } from './articles';
import {
  expectGoldenFile,
  expectGoldenPages,
  expectGoldenText,
  layoutContext,
  tableToJson,
} from './helpers';

const de = { language: 'de', decimalSeparator: ',' } as const;
const snapshot = buildGoldenArticleDocument();
const ctx = articleContext(snapshot);
const bom = buildBillOfMaterials(ctx, DefaultBomOptions);
const devices = buildDeviceList(ctx);
const layout = layoutContext(undefined, ctx.state);

const bomTemplate = getBuiltinReportTemplate('billOfMaterials', 'de');
const bomTable = applyReportTemplate(formatReportTable(bom, de), prepareBomTemplate(bomTemplate));
const deviceTable = applyReportTemplate(
  formatReportTable(devices, de),
  getBuiltinReportTemplate('deviceList', 'de'),
);

function csvBytes(table: typeof bomTable): Uint8Array {
  const r = serializeCsv(reportTableToCsv(table), 'excelDe');
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

describe('Golden je Stufe: Stückliste, Betriebsmittelliste', () => {
  it('Stückliste: Modell, Tabelle, CSV, Seitenmodell', () => {
    expectGoldenText('foerderband.bom.model.json', `${JSON.stringify(bom, null, 2)}\n`);
    expectGoldenText('foerderband.bom.table.json', tableToJson(bomTable));
    expectGoldenFile('foerderband.bom.csv', csvBytes(bomTable));
    expectGoldenPages('foerderband.bom.pages.json', layoutTemplateTable(bomTable, layout, {}));
  });
  it('Betriebsmittelliste: Modell, Tabelle, CSV, Seitenmodell', () => {
    expectGoldenText('foerderband.device-list.model.json', `${JSON.stringify(devices, null, 2)}\n`);
    expectGoldenText('foerderband.device-list.table.json', tableToJson(deviceTable));
    expectGoldenFile('foerderband.device-list.csv', csvBytes(deviceTable));
    expectGoldenPages(
      'foerderband.device-list.pages.json',
      layoutTemplateTable(deviceTable, layout, {}),
    );
  });
  it('Summen exakt in Ganzzahlen (1/10 000 EUR)', () => {
    expect(bom.totals).toEqual([{ currency: 'EUR', amount: 8_358_550 }]);
    expect(bom.groups[0]?.linesWithoutPrice).toBe(0);
    const usa = buildBillOfMaterials(articleContext(snapshot, 'USA'), {
      ...DefaultBomOptions,
      variant: 'USA',
    });
    expect(usa.totals).toEqual([{ currency: 'EUR', amount: 8_708_550 }]);
    const byLocation = buildBillOfMaterials(ctx, { ...DefaultBomOptions, grouping: 'location' });
    expect(byLocation.groups.map((g) => g.key)).toEqual(['+B1', '+M1', '+S1']);
    expect(byLocation.totals).toEqual(bom.totals);
  });
  it('Zubehör abschaltbar, Filter nach Betriebsmittel', () => {
    const noAcc = buildBillOfMaterials(ctx, { ...DefaultBomOptions, includeAccessories: false });
    const keys = noAcc.groups[0]?.lines.map((l) => l.orderNumber) ?? [];
    expect(keys).not.toContain('BWN-HB-11');
    expect(keys).toContain('BWN-SC-9-24');
    const k1 = [...ctx.state.devices.values()].find((d) => d.productCode === 'K1');
    const only = buildBillOfMaterials(ctx, {
      ...DefaultBomOptions,
      filter: { deviceIds: [k1?.id ?? ''] },
    });
    expect(only.groups[0]?.lines.map((l) => l.orderNumber)).toEqual(['BWN-HB-11', 'BWN-SC-9-24']);
  });
  it('Warnung Kabellänge nur im Bericht der Gruppe -W3 (+S1)', () => {
    const byLocation = buildBillOfMaterials(ctx, { ...DefaultBomOptions, grouping: 'location' });
    const table = formatReportTable(byLocation, de);
    const warn = table.groups.map((g) => g.rows.filter((r) => r.kind === 'warning').length);
    expect(warn).toEqual([0, 0, 1]);
  });
});

describe('Überlauf der Preisrechnung', () => {
  it('zu großer Gesamtpreis wird zur Warnzeile, die Berichtsseiten bleiben', () => {
    const base = buildGoldenArticleDocument();
    // gültige Höchstwerte: Menge × Preis liegt oberhalb der sicheren Ganzzahl
    const huge = {
      ...base,
      articles: base.articles.map((a) =>
        a.price === null
          ? a
          : { ...a, price: { ...a.price, amount: ArticleLimits.maxPriceAmount } },
      ),
      articleAssignments: base.articleAssignments.map((a) => ({
        ...a,
        quantity: ArticleLimits.maxQuantity,
      })),
    };
    const ctx = articleContext(huge);
    const model = buildBillOfMaterials(ctx, DefaultBomOptions);
    const lines = model.groups.flatMap((g) => g.lines);
    expect(lines.some((l) => l.unitPrice !== null && l.totalPrice === null)).toBe(true);
    expect(model.warnings.map((w) => w.messageKey)).toContain('warnings.lineTotalTooLarge');
    const table = formatReportTable(model, { language: 'de', decimalSeparator: ',' });
    expect(JSON.stringify(table)).toContain('zu groß');
    const { set } = pageSetOf(withDefinitions(huge));
    expect(set.pages.get(defId(4))?.length).toBeGreaterThan(0);
  });
});

describe('Vorlagen auf der Stückliste', () => {
  const body = (patch: Partial<typeof bomTemplate>) =>
    prepareBomTemplate({ ...bomTemplate, ...patch });
  const apply = (patch: Partial<typeof bomTemplate>) =>
    reportTableToCsv(applyReportTemplate(formatReportTable(bom, de), body(patch)));

  it('Spalte ausblenden und umordnen', () => {
    const columns = bomTemplate.columns
      .map((c) => (c.key === 'devices' ? { ...c, visible: false } : c))
      .sort((a, b) => (a.key === 'orderNumber' ? -1 : b.key === 'orderNumber' ? 1 : 0));
    const csv = apply({ columns });
    expect(csv.header[0]).toBe('Bestellnummer');
    expect(csv.header).not.toContain('Betriebsmittel');
  });
  it('Sortierung absteigend nach Gesamtpreis', () => {
    const csv = apply({ sort: [{ column: 'totalPrice', direction: 'desc' }] });
    expect(csv.rows[0]?.[4]).toBe('BWN-MOT-075');
  });
  it('Filter Hersteller equals', () => {
    const csv = apply({
      filters: [{ column: 'manufacturer', operator: 'equals', value: 'Beispielwerk Süd' }],
    });
    const data = csv.rows.filter((r) => /^\d+$/.test(r[0] ?? ''));
    expect(data).toHaveLength(11);
    expect(csv.rows.at(-1)?.[8]).toBe('74,80');
  });
  it('Gruppierung nach Hersteller zeigt die Gruppenspalte', () => {
    const t = body({ options: { grouping: 'manufacturer' } });
    const model = buildBillOfMaterials(ctx, { ...DefaultBomOptions, grouping: 'manufacturer' });
    const csv = reportTableToCsv(applyReportTemplate(formatReportTable(model, de), t));
    expect(csv.header[0]).toBe('Gruppe');
    expect(
      new Set(
        csv.rows.filter((r) => r[1] !== 'Summe EUR' && /^\d+$/.test(r[1] ?? '')).map((r) => r[0]),
      ),
    ).toEqual(new Set(['Beispielwerk Nord', 'Beispielwerk Süd']));
  });
  it('Summe Menge und Gesamtpreis', () => {
    const csv = apply({ sums: ['quantity', 'totalPrice'] });
    const sum = csv.rows.find((r) => r[0] === 'Summe EUR');
    expect(sum?.[8]).toBe('835,86');
  });
});

describe('Determinismus bei umgekehrter ID-Vergabe', () => {
  it('Stückliste und Betriebsmittelliste unabhängig von den IDs', () => {
    const UUIDLIKE = /^(golden-art-|[0-9a-f]{8}-[0-9a-f]{4}-)/;
    const found: string[] = [];
    const builtin = new Set<string>([
      ...snapshot.titleBlockTemplates.map((t) => t.id),
      ...snapshot.layers.map((l) => l.id),
    ]);
    JSON.stringify(snapshot, (_k, v: unknown) => {
      if (typeof v === 'string' && UUIDLIKE.test(v) && !builtin.has(v) && !found.includes(v))
        found.push(v);
      return v;
    });
    found.sort();
    const map = new Map(
      found.map((id, i) => [
        id,
        `ffffffff-0000-4000-8000-${(found.length - i).toString(16).padStart(12, '0')}`,
      ]),
    );
    const remapped = JSON.parse(
      JSON.stringify(snapshot, (_k, v: unknown) => (typeof v === 'string' ? (map.get(v) ?? v) : v)),
    ) as DocumentSnapshot;
    const ctx2 = articleContext({
      ...remapped,
      terminalBridges: remapped.terminalBridges.map((b) => ({
        ...b,
        entryIds: [...b.entryIds].sort(),
      })),
    });
    const t2 = applyReportTemplate(
      formatReportTable(buildBillOfMaterials(ctx2, DefaultBomOptions), de),
      prepareBomTemplate(bomTemplate),
    );
    expect(reportTableToCsv(t2)).toEqual(reportTableToCsv(bomTable));
    const d2 = applyReportTemplate(
      formatReportTable(buildDeviceList(ctx2), de),
      getBuiltinReportTemplate('deviceList', 'de'),
    );
    expect(reportTableToCsv(d2)).toEqual(reportTableToCsv(deviceTable));
  });
});

describe('Inhaltsverzeichnis, Deckblatt', () => {
  const withDefs = withDefinitions(snapshot);
  it('Seitensatz: Kennungen, definitionId, pageNumbering', () => {
    const { set, state } = pageSetOf(withDefs);
    expect(set.order.entries.slice(0, 2).map((e) => e.designation)).toEqual(['DB/1', 'IHV/1']);
    const all = [...set.pages.values()].flat();
    expect(all.length).toBe(set.order.entries.filter((e) => e.ref.type === 'report').length);
    for (const p of all) {
      expect(p.definitionId).toBeDefined();
      const entry = set.order.entries.find(
        (e) =>
          e.ref.type === 'report' &&
          e.ref.definitionId === p.definitionId &&
          e.ref.index === p.index,
      );
      expect(p.pageNumbering).toEqual({ index: entry?.sheet, count: set.order.entries.length });
      expect(entry?.designation).toBe(p.designation);
    }
    expect(set.pages.get(defId(4))?.[0]?.designation).toBe('STL/1');
    expect(state.pages.size).toBeGreaterThan(0);
  });
  it('Modelle: Inhaltsverzeichnis und Deckblatt Golden', () => {
    const { set, state } = pageSetOf(withDefs);
    const toc = buildTableOfContents({ ...articleContext(withDefs), pageOrder: set.order });
    expect(toc.rows.length).toBe(set.order.entries.length);
    expectGoldenText('foerderband.toc.model.json', `${JSON.stringify(toc, null, 2)}\n`);
    expectGoldenPages('foerderband.toc.pages.json', set.pages.get(defId(2)) ?? []);
    const cover = buildCoverSheet(
      ctx,
      getBuiltinReportTemplate('coverSheet', 'de').coverSheet ?? { fields: [], topPermille: 0 },
    );
    expect(cover.fields[0]).toEqual({ label: '', value: 'Förderband', emphasis: 'title' });
    expectGoldenText('foerderband.cover.model.json', `${JSON.stringify(cover, null, 2)}\n`);
    expectGoldenPages('foerderband.cover.pages.json', set.pages.get(defId(1)) ?? []);
    expect(
      layoutCoverSheet(cover, layoutContext(undefined, state), {
        language: 'de',
        topPermille: 250,
        title: 'Deckblatt',
        designationPrefix: 'DB',
      }),
    ).toHaveLength(1);
    expectGoldenPages('foerderband.page-set.bom.pages.json', set.pages.get(defId(4)) ?? []);
  });
  it('Fixpunkt: Wechsel von 1 auf 2 Seiten des Inhaltsverzeichnisses', () => {
    // Viele Berichtsdefinitionen erzwingen viele Zeilen.
    const many = withDefinitions(snapshot, [
      ...Array.from({ length: 60 }, (_, i) => ({
        id: defId(100 + i),
        reportKind: 'coverSheet' as const,
        section: 'back' as const,
        sortIndex: 10 + i,
        title: `Deckblatt ${String(i)}`,
        templateId: null,
        filter: {},
        pageFormat: null,
        orientation: null,
        frameTemplateId: null,
        designationPrefix: '',
      })),
      {
        id: defId(1),
        reportKind: 'tableOfContents' as const,
        section: 'front' as const,
        sortIndex: 0,
        title: '',
        templateId: null,
        filter: {},
        pageFormat: null,
        orientation: null,
        frameTemplateId: null,
        designationPrefix: '',
      },
    ]);
    const { set } = pageSetOf(many);
    const tocPages = set.pages.get(defId(1)) ?? [];
    expect(tocPages.length).toBeGreaterThan(1);
    const rowsInToc = set.order.entries.length;
    expect(rowsInToc).toBeGreaterThan(60);
    // Das Inhaltsverzeichnis zählt seine eigenen Seiten mit.
    expect(
      set.order.entries.filter((e) => e.ref.type === 'report' && e.ref.definitionId === defId(1)),
    ).toHaveLength(tocPages.length);
    expect(set.tocRuns).toBeLessThanOrEqual(3);
  });
});

describe('Übernahme unveränderter Definitionen', () => {
  const withDefs = withDefinitions(snapshot);
  const changed = (...k: EntityKind[]): ReadonlySet<EntityKind> => new Set(k);

  it('ohne Änderung wird alles übernommen, auch das Inhaltsverzeichnis', () => {
    const first = pageSetOf(withDefs);
    const second = pageSetOf(withDefs, { set: first.set, changedKinds: changed() });
    expect([...second.set.reused].sort()).toEqual([1, 2, 3, 4, 5, 6, 7].map(defId).sort());
    expect(second.set.tocRuns).toBe(0);
    expect(second.set.order).toEqual(first.set.order);
  });
  it('Projekteigenschaft geändert: Deckblatt neu, Inhaltsverzeichnis bleibt', () => {
    const first = pageSetOf(withDefs);
    const second = pageSetOf(withDefs, { set: first.set, changedKinds: changed('property') });
    expect(second.set.reused.has(defId(1))).toBe(false);
    expect(second.set.reused.has(defId(2))).toBe(true);
    expect(second.set.reused.has(defId(4))).toBe(true);
  });
  it('Seitentitel geändert: Inhaltsverzeichnis neu, Seitenzahlen bleiben', () => {
    const first = pageSetOf(withDefs);
    const edited = {
      ...withDefs,
      pages: withDefs.pages.map((p, i) => (i === 0 ? { ...p, title: 'Neuer Titel' } : p)),
    };
    const second = pageSetOf(edited, { set: first.set, changedKinds: changed('page') });
    expect(second.set.reused.has(defId(2))).toBe(false);
    expect(second.set.order.entries).toHaveLength(first.set.order.entries.length);
  });
  it('andere Seitenzahl eines Berichts baut das Inhaltsverzeichnis neu', () => {
    const first = pageSetOf(withDefs);
    const fewer = withDefinitions(
      snapshot,
      withDefs.reportDefinitions.filter((d) => d.id !== defId(7)),
    );
    const second = pageSetOf(fewer, { set: first.set, changedKinds: changed() });
    expect(second.set.reused.has(defId(2))).toBe(false);
  });
  it('Artikelzuordnung geändert: Stückliste und Betriebsmittelliste neu, Klemmenplan übernommen', () => {
    const first = pageSetOf(withDefs);
    const second = pageSetOf(withDefs, {
      set: first.set,
      changedKinds: changed('articleAssignment'),
    });
    expect(second.set.reused.has(defId(4))).toBe(false);
    expect(second.set.reused.has(defId(3))).toBe(false);
    expect(second.set.reused.has(defId(5))).toBe(true);
    expect(second.set.reused.has(defId(7))).toBe(true);
  });
  it('Einstellungen lösen immer aus', () => {
    const first = pageSetOf(withDefs);
    const second = pageSetOf(withDefs, { set: first.set, changedKinds: changed('settings') });
    expect(second.set.reused.size).toBe(0);
  });
  it('geänderte Definition wird neu berechnet', () => {
    const first = pageSetOf(withDefs);
    const edited = withDefinitions(
      snapshot,
      withDefs.reportDefinitions.map((d) =>
        d.id === defId(4) ? { ...d, title: 'Materialliste' } : d,
      ),
    );
    const second = pageSetOf(edited, { set: first.set, changedKinds: changed('reportDefinition') });
    expect(second.set.reused.has(defId(4))).toBe(false);
    expect(second.set.reused.has(defId(5))).toBe(true);
    expect(second.set.pages.get(defId(4))?.[0]?.title).toBe('Materialliste');
  });
});
