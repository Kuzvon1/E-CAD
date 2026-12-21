import { describe, expect, it } from 'vitest';
import type {
  Article,
  ArticleAssignment,
  ChangeSet,
  Device,
  EntityChange,
  StripEntry,
  TerminalStrip,
} from '../src/index';
import {
  ArticleReportPerformanceBudget,
  applyChangeSet,
  resolveArticleUsages,
  resolveDeviceUsages,
} from '../src/index';
import { createSequentialIdGenerator } from '../src/test-support/index';
import { goldenState } from './articlesHelpers';
import { bestMedianMs, bestMedianMsSpaced } from './helpers';
import { def, must } from './helpers';

/** Plan M6: 5 000 Betriebsmittel × 3 Artikel + 300 Leisten à 50 Klemmen (Budget `resolveUsagesMs`). */
function bigState() {
  const base = goldenState();
  const gen = createSequentialIdGenerator('perf');
  const changes: EntityChange[] = [];
  const ins = (kind: EntityChange['kind'], after: { id: string }): void => {
    changes.push({ kind, id: after.id, before: null, after } as unknown as EntityChange);
  };
  const type = def([...base.terminalTypes.values()][0]);
  const articles: Article[] = Array.from({ length: 40 }, (_, i) => ({
    id: gen(),
    manufacturer: 'Perf',
    orderNumber: `P-${String(i)}`,
    typeDesignation: '',
    description: '',
    category: '',
    unit: 'piece',
    price: { amount: 1_000, currency: 'EUR' },
    dimensions: { width: null, height: null, depth: null },
    datasheetUrl: '',
    eclassCode: '',
    eclassVersion: '',
    accessories:
      i % 5 === 0 ? [{ manufacturer: '', orderNumber: `P-${String(i + 1)}`, quantity: 1_000 }] : [],
    properties: {},
  }));
  for (const a of articles) ins('article', a);
  const assign = (owner: ArticleAssignment['owner'], article: Article, n: number): void => {
    const a: ArticleAssignment = {
      id: gen(),
      articleId: article.id,
      owner,
      sortIndex: n * 10,
      quantity: 1_000,
      quantityMode: 'fixed',
      purpose: 'part',
      variant: '',
    };
    ins('articleAssignment', a);
  };
  const dev = (code: string): Device => ({
    id: gen(),
    functionNodeId: null,
    locationNodeId: null,
    productCode: code,
    description: '',
    properties: {},
  });
  for (let i = 0; i < 5_000; i++) {
    const d = dev(`K${String(i + 1)}`);
    ins('device', d);
    for (let k = 0; k < 3; k++)
      assign({ kind: 'device', id: d.id }, def(articles[(i + k) % 40]), k + 1);
  }
  assign({ kind: 'terminalType', id: type.id }, def(articles[3]), 1);
  for (let s = 0; s < 300; s++) {
    const d = dev(`X${String(s + 1)}`);
    ins('device', d);
    const strip: TerminalStrip = { id: gen(), deviceId: d.id, kind: 'terminalStrip' };
    ins('terminalStrip', strip);
    for (let e = 0; e < 50; e++) {
      const entry: StripEntry = {
        id: gen(),
        stripId: strip.id,
        sortIndex: (e + 1) * 10,
        kind: 'terminal',
        name: String(e + 1),
        terminalTypeId: type.id,
        levelCount: type.levelCount,
        description: '',
      };
      ins('stripEntry', entry);
    }
  }
  const cs: ChangeSet = { changes };
  return must(applyChangeSet(base, cs));
}

describe('resolveArticleUsages Budget', () => {
  const state = bigState();
  it('Ergebnis stimmt (15 000 Geräteverwendungen + 15 000 Klemmen + Zubehör)', () => {
    const m = resolveArticleUsages(state);
    expect(m.usages.length).toBeGreaterThan(30_000);
  });
  it(`≤ ${String(ArticleReportPerformanceBudget.resolveUsagesMs)} ms (Median)`, async () => {
    const ms = await bestMedianMsSpaced(5, () => resolveArticleUsages(state), {
      budget: ArticleReportPerformanceBudget.resolveUsagesMs,
      rounds: 60,
      pauseMs: 500,
    });
    expect(ms).toBeLessThanOrEqual(ArticleReportPerformanceBudget.resolveUsagesMs);
  }, 90_000);
  it('Auflösung für ein Betriebsmittel ist klein gegenüber dem Gesamtlauf', () => {
    const d = def([...state.devices.values()].find((x) => x.productCode === 'X7'));
    const ms = bestMedianMs(5, () => resolveDeviceUsages(state, [d.id]), { budget: 10 });
    expect(ms).toBeLessThan(25);
  });
});
