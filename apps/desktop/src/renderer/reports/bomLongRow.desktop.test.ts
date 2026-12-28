import {
  approximateTextMetrics,
  computeConnectivity,
  createDocumentState,
  type ArticleAssignment,
  type Device,
  type DocumentSnapshot,
  type ReportDefinition,
  type ReportPageLayout,
} from '@ecad/core';
import { buildGoldenArticleDocument } from '@ecad/core/test-support';
import { writePdf } from '@ecad/io';
import {
  buildBillOfMaterials,
  buildProjectPageOrder,
  buildReportPageSet,
  createReportBuildContext,
  extendBuildContext,
  formatMoney,
  getBuiltinReportTemplate,
  lazyArticleUsages,
} from '@ecad/reports';
import { describe, expect, it } from 'vitest';
import fontData from '../assets/fonts/NotoSans-Regular.ttf?inline';
import { buildReportPagesPdfRequest } from './reportPipeline';

/** M12 T5 Abnahme 1 (ADR 0077): eine Stücklistenzeile mit 300 Betriebsmitteln in Ansicht und PDF. */
const Count = 300;
const id = (prefix: string, i: number): string =>
  `${prefix}-0000-4000-8000-${String(i).padStart(12, '0')}`;
const codes = Array.from({ length: Count }, (_, i) => `K${String(1000 + i)}`);

function snapshot(): DocumentSnapshot {
  const base = buildGoldenArticleDocument();
  const article = base.articles[0];
  const device = base.devices[0];
  const assignment = base.articleAssignments[0];
  if (article === undefined || device === undefined || assignment === undefined) {
    throw new Error('Beispielprojekt');
  }
  const definition: ReportDefinition = {
    id: id('dddddddd', 1),
    reportKind: 'billOfMaterials',
    section: 'back',
    sortIndex: 10,
    title: '',
    templateId: null,
    filter: {},
    pageFormat: 'A4',
    orientation: 'portrait',
    frameTemplateId: null,
    designationPrefix: '',
  };
  return {
    ...base,
    articles: [...base.articles, { ...article, id: id('aaaaaaaa', 1), orderNumber: 'ZZ-VIELE' }],
    devices: [
      ...base.devices,
      ...codes.map((productCode, i): Device => ({ ...device, id: id('bbbbbbbb', i), productCode })),
    ],
    articleAssignments: [
      ...base.articleAssignments,
      ...codes.map((_, i): ArticleAssignment => ({
        ...assignment,
        id: id('cccccccc', i),
        articleId: id('aaaaaaaa', 1),
        owner: { kind: 'device', id: id('bbbbbbbb', i) },
      })),
    ],
    reportDefinitions: [definition],
  };
}

const textsOf = (page: ReportPageLayout) =>
  page.graphics.flatMap((g) => (g.kind === 'text' ? [g] : []));

describe('Stücklistenzeile mit 300 Betriebsmitteln', () => {
  const created = createDocumentState(snapshot());
  if (!created.ok) throw new Error(JSON.stringify(created.error));
  const state = created.value;
  const build = () =>
    extendBuildContext(createReportBuildContext(state, computeConnectivity(state)), {
      usages: lazyArticleUsages(state, ''),
      pageOrder: buildProjectPageOrder(state, new Map()),
      projectInfo: {
        projectId: '',
        name: '',
        description: '',
        createdAt: '',
        modifiedAt: '',
        createdWithAppVersion: '',
      },
    });
  const set = buildReportPageSet(state, {
    build: build(),
    layout: { state, settings: state.settings.reports, metrics: approximateTextMetrics },
    language: 'de',
    decimalSeparator: ',',
  });
  const pages = [...set.pages.values()].flat();

  it('jedes Kennzeichen genau einmal, keine Zelle unter Faktor 0,75, Fortsetzung', () => {
    const texts = pages.flatMap(textsOf);
    const all = texts.map((t) => t.text).join(' ');
    for (const code of codes) expect(all.split(code).length - 1, code).toBe(1);
    for (const t of texts) {
      if (t.maxWidth === null) continue;
      const width = approximateTextMetrics.measureLine(t.text, t.height, 'standard');
      expect(t.maxWidth / width, t.text).toBeGreaterThanOrEqual(0.75);
    }
    const carriers = pages.filter((p) => textsOf(p).some((t) => /K1\d{3}/.test(t.text)));
    expect(carriers.length).toBeGreaterThan(1);
    const follow = carriers[1];
    expect(follow && textsOf(follow).some((t) => t.text.startsWith('Fortsetzung'))).toBe(true);
    // Menge und Bestellnummer der Zeile stehen nur einmal.
    expect(texts.filter((t) => t.text === String(Count))).toHaveLength(1);
    // Keine Zeile ragt aus dem Blatt.
    for (const p of pages) for (const t of textsOf(p)) expect(t.y).toBeLessThan(29_700);
  });

  it('die Summe bleibt die des Modells', () => {
    const model = buildBillOfMaterials(build(), { grouping: 'none', includeAccessories: true });
    const amount = model.totals[0]?.amount ?? 0;
    const sum = formatMoney(BigInt(amount), ',');
    expect(amount).toBeGreaterThan(0);
    // In der schmalen Spalte (A4 hoch) kann der Betrag umbrochen sein: Zeilen einer Zelle folgen direkt.
    const joined = pages
      .flatMap(textsOf)
      .map((t) => t.text)
      .join('');
    expect(joined.split(sum).length - 1).toBe(1);
  });

  it('PDF: alle Seiten mit denselben Texten', () => {
    const request = buildReportPagesPdfRequest(
      { state, projectInfo: null, language: 'de', translate: (key) => key },
      set,
      () => 'Stückliste',
      'Berichte',
    );
    if (request === null) throw new Error('keine Seiten');
    expect(request.pages).toHaveLength(pages.length);
    const written = request.pages.flatMap((p) =>
      p.items.flatMap((item) => item.commands.flatMap((c) => (c.op === 'text' ? [c.text] : []))),
    );
    const all = written.join(' ');
    for (const code of codes) expect(all.split(code).length - 1, code).toBe(1);
    const font = Uint8Array.from(atob(fontData.slice(fontData.indexOf(',') + 1)), (c) =>
      c.charCodeAt(0),
    );
    const pdf = writePdf({
      pages: request.pages,
      bookmarks: request.bookmarks,
      font: { bytes: font },
      subsetFont: true,
      deflate: null,
      metadata: {
        title: 'Berichte',
        author: '',
        subject: '',
        creator: 'test',
        creationDate: null,
      },
    });
    expect(pdf.ok).toBe(true);
  });
});

describe('Dieselbe Zeile mit eigener, schmaler Vorlage in Englisch (M12 T10)', () => {
  const builtin = getBuiltinReportTemplate('billOfMaterials', 'en');
  const templateId = id('eeeeeeee', 1);
  const base = snapshot();
  const created = createDocumentState({
    ...base,
    reportTemplates: [
      {
        ...builtin,
        id: templateId,
        name: 'Schmal',
        description: '',
        columns: builtin.columns.map((c) => ({ ...c, width: 2200 })),
      },
    ],
    reportDefinitions: base.reportDefinitions.map((d) => ({ ...d, templateId })),
  });
  if (!created.ok) throw new Error(JSON.stringify(created.error));
  const state = created.value;

  it('jedes Kennzeichen genau einmal, keine Zelle unter Faktor 0,75, englische Fortsetzung', () => {
    const set = buildReportPageSet(state, {
      build: extendBuildContext(createReportBuildContext(state, computeConnectivity(state)), {
        usages: lazyArticleUsages(state, ''),
        pageOrder: buildProjectPageOrder(state, new Map()),
        projectInfo: {
          projectId: '',
          name: '',
          description: '',
          createdAt: '',
          modifiedAt: '',
          createdWithAppVersion: '',
        },
      }),
      layout: { state, settings: state.settings.reports, metrics: approximateTextMetrics },
      language: 'en',
      decimalSeparator: '.',
    });
    const texts = [...set.pages.values()].flat().flatMap(textsOf);
    const all = texts.map((t) => t.text).join(' ');
    for (const code of codes) expect(all.split(code).length - 1, code).toBe(1);
    for (const t of texts) {
      if (t.maxWidth === null) continue;
      const width = approximateTextMetrics.measureLine(t.text, t.height, 'standard');
      expect(t.maxWidth / width, t.text).toBeGreaterThanOrEqual(0.75);
    }
    expect(all).toMatch(/continu/i);
    expect(all).not.toContain('Fortsetzung');
  });
});
