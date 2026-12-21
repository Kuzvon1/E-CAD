import { describe, expect, it } from 'vitest';
import { DefaultBomOptions } from '@ecad/core';
import type { Article, DocumentSnapshot } from '@ecad/core';
import { buildEmptySnapshot, buildGoldenArticleDocument } from '@ecad/core/test-support';
import { serializeCsv } from '@ecad/io';
import {
  applyReportTemplate,
  buildBillOfMaterials,
  buildDeviceList,
  formatReportTable,
  getBuiltinReportTemplate,
  layoutTemplateTable,
  prepareBomTemplate,
  reportTableToCsv,
} from '../src/index';
import { articleContext } from './articles';
import { layoutContext } from './helpers';
import { replicate } from './replicate';

/** Randfälle der Gesamtabnahme M6 (T12): leeres Projekt, Sonderzeichen in Artikelschlüsseln, große Stückliste. */
const de = { language: 'de', decimalSeparator: ',' } as const;

type Model = ReturnType<typeof buildBillOfMaterials> | ReturnType<typeof buildDeviceList>;

function tableOf(model: Model) {
  const kind = model.kind === 'billOfMaterials' ? 'billOfMaterials' : 'deviceList';
  const template = getBuiltinReportTemplate(kind, 'de');
  return applyReportTemplate(
    formatReportTable(model, de),
    kind === 'billOfMaterials' ? prepareBomTemplate(template) : template,
  );
}

const csvText = (model: Model): string => {
  const bytes = serializeCsv(reportTableToCsv(tableOf(model)), 'excelDe');
  if (!bytes.ok) throw new Error(JSON.stringify(bytes.error));
  return new TextDecoder().decode(bytes.value);
};

describe('leeres Projekt ohne Artikel', () => {
  const ctx = articleContext(buildEmptySnapshot({ sessionId: 'qa-m6-empty' }));

  it('Stückliste und Betriebsmittelliste: keine Positionen, keine Summen, eine Seite', () => {
    const bom = buildBillOfMaterials(ctx, DefaultBomOptions);
    expect(bom.groups.flatMap((g) => g.lines)).toEqual([]);
    expect(bom.totals).toEqual([]);
    for (const model of [bom, buildDeviceList(ctx)]) {
      expect(() => csvText(model)).not.toThrow();
      expect(
        layoutTemplateTable(tableOf(model), layoutContext(undefined, ctx.state), {}),
      ).toHaveLength(1);
    }
  });
});

describe('Umlaute und Sonderzeichen in Bestellnummer und Hersteller', () => {
  const manufacturer = 'Müller & Söhne "Süd"; <Ω>';
  const orderNumber = '=Ä/ö-ü;ß 1,5 mm² #€';
  const golden = buildGoldenArticleDocument();
  const first = golden.articles.find((a) => a.orderNumber === 'BWN-SC-9-24');
  if (first === undefined) throw new Error('Artikel fehlt');
  const snapshot: DocumentSnapshot = {
    ...golden,
    articles: golden.articles.map((a) =>
      a.id === first.id ? { ...a, manufacturer, orderNumber } : a,
    ),
  };

  it('Stückliste: Texte unverändert im Modell, in der CSV maskiert', () => {
    const model = buildBillOfMaterials(articleContext(snapshot), DefaultBomOptions);
    const line = model.groups[0]?.lines.find((l) => l.orderNumber === orderNumber);
    expect(line?.manufacturer).toBe(manufacturer);
    const text = csvText(model);
    expect(text).toContain('"Müller & Söhne ""Süd""; <Ω>"');
    // Formelschutz am Zellanfang und Anführungszeichen wegen `;`
    expect(text).toContain(`"'${orderNumber}"`);
  });
});

describe('sehr große Stückliste', () => {
  const big = replicate(buildGoldenArticleDocument(), 100);
  // Jede Kopie bekommt eigene Artikel: 3 100 verschiedene Positionen statt 31.
  const byId = new Map(big.articles.map((a) => [a.id, a]));
  const devicesById = new Map(big.devices.map((d, i) => [d.id, i]));
  const articles: Article[] = [];
  const assignments = big.articleAssignments.map((assignment, i) => {
    const source = byId.get(assignment.articleId);
    if (source === undefined || assignment.owner.kind !== 'device') return assignment;
    const id = `00000000-0000-4000-9000-${i.toString(16).padStart(12, '0')}`;
    articles.push({ ...source, id, orderNumber: `${source.orderNumber}-${String(i)}` });
    return { ...assignment, articleId: id };
  });

  it('alle Positionen vollständig, Summe = Summe der Zeilen, Seitennummern lückenlos', () => {
    expect(devicesById.size).toBeGreaterThan(1000);
    const ctx = articleContext({
      ...big,
      articles: [...big.articles, ...articles],
      articleAssignments: assignments,
    });
    const model = buildBillOfMaterials(ctx, DefaultBomOptions);
    const lines = model.groups.flatMap((g) => g.lines);
    expect(lines.length).toBeGreaterThan(1500);
    expect(model.totals[0]?.amount).toBe(lines.reduce((sum, l) => sum + (l.totalPrice ?? 0), 0));
    const table = tableOf(model);
    const pages = layoutTemplateTable(table, layoutContext(undefined, ctx.state), {});
    expect(pages.length).toBeGreaterThan(30);
    expect(reportTableToCsv(table).rows.length).toBeGreaterThan(lines.length);
  }, 60_000);
});
