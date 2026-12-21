import { describe, expect, it } from 'vitest';
import {
  ArticleReportPerformanceBudget,
  DefaultBomOptions,
  resolveArticleUsages,
} from '@ecad/core';
import { buildGoldenArticleDocument } from '@ecad/core/test-support';
import {
  applyReportTemplate,
  buildBillOfMaterials,
  formatReportTable,
  getBuiltinReportTemplate,
  layoutTemplateTable,
  prepareBomTemplate,
} from '../src/index';
import { articleContext, defaultDefinitions, pageSetOf, withDefinitions } from './articles';
import { layoutContext } from './helpers';
import { replicate } from './replicate';

declare const console: { log(message: string): void };

function medianMs(runs: number, f: () => void): number {
  f();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    f();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)] ?? 0;
}

describe('Berichte M6 – Benchmark (ArticleReportPerformanceBudget)', () => {
  it('Stückliste 5 040 Betriebsmittel inkl. Tabelle und Layout', () => {
    const ctx = articleContext(replicate(buildGoldenArticleDocument(), 315));
    const layout = layoutContext(undefined, ctx.state);
    const template = prepareBomTemplate(getBuiltinReportTemplate('billOfMaterials', 'de'));
    let pages = 0;
    const ms = medianMs(5, () => {
      const model = buildBillOfMaterials(ctx, DefaultBomOptions);
      const table = applyReportTemplate(
        formatReportTable(model, { language: 'de', decimalSeparator: ',' }),
        template,
      );
      pages = layoutTemplateTable(table, layout, {}).length;
    });
    console.log(
      `Stückliste: ${ms.toFixed(1)} ms (${String(ctx.state.devices.size)} Betriebsmittel, ${String(pages)} Seiten)`,
    );
    expect(ms).toBeLessThanOrEqual(ArticleReportPerformanceBudget.billOfMaterialsMs);
    const usagesMs = medianMs(5, () => void resolveArticleUsages(ctx.state));
    console.log(`resolveArticleUsages: ${usagesMs.toFixed(1)} ms`);
    expect(usagesMs).toBeLessThanOrEqual(ArticleReportPerformanceBudget.resolveUsagesMs);
  });

  it('Alle Berichtsseiten eines Projekts mit rund 500 Seiten', () => {
    const snapshot = withDefinitions(
      replicate(buildGoldenArticleDocument(), 250),
      defaultDefinitions(),
    );
    let pageCount = 0;
    const ms = medianMs(3, () => {
      pageCount = pageSetOf(snapshot).set.order.entries.length;
    });
    console.log(`Seitensatz: ${ms.toFixed(1)} ms (${String(pageCount)} Blätter)`);
    expect(ms).toBeLessThanOrEqual(ArticleReportPerformanceBudget.fullReportSetMs);
  }, 60_000);
});
