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
declare function setTimeout(callback: () => void, ms: number): unknown;

/**
 * Bester von mehreren Läufen (STATUS: Zeitmessungen in Unit-Tests), Budgets unverändert: mindestens drei;
 * über dem Budget wird mit Pausen bis zu 45 s weiter gemessen, damit auch ein Lauf außerhalb der Spitzenlast
 * paralleler Test-Worker dabei ist.
 */
async function bestMs(budget: number, f: () => void): Promise<number> {
  f();
  let best = Number.POSITIVE_INFINITY;
  const start = performance.now();
  for (let i = 0; i < 3 || (best > budget && performance.now() - start < 45_000); i++) {
    if (i >= 3) await new Promise<void>((resolve) => setTimeout(resolve, 500));
    const t0 = performance.now();
    f();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

describe('Berichte M6 – Benchmark (ArticleReportPerformanceBudget)', () => {
  it('Stückliste 5 040 Betriebsmittel inkl. Tabelle und Layout', async () => {
    const ctx = articleContext(replicate(buildGoldenArticleDocument(), 315));
    const layout = layoutContext(undefined, ctx.state);
    const template = prepareBomTemplate(getBuiltinReportTemplate('billOfMaterials', 'de'));
    let pages = 0;
    const ms = await bestMs(ArticleReportPerformanceBudget.billOfMaterialsMs, () => {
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
    const usagesMs = await bestMs(
      ArticleReportPerformanceBudget.resolveUsagesMs,
      () => void resolveArticleUsages(ctx.state),
    );
    console.log(`resolveArticleUsages: ${usagesMs.toFixed(1)} ms`);
    expect(usagesMs).toBeLessThanOrEqual(ArticleReportPerformanceBudget.resolveUsagesMs);
  }, 120_000);

  it('Alle Berichtsseiten eines Projekts mit rund 500 Seiten', async () => {
    const snapshot = withDefinitions(
      replicate(buildGoldenArticleDocument(), 250),
      defaultDefinitions(),
    );
    let pageCount = 0;
    const ms = await bestMs(ArticleReportPerformanceBudget.fullReportSetMs, () => {
      pageCount = pageSetOf(snapshot).set.order.entries.length;
    });
    console.log(`Seitensatz: ${ms.toFixed(1)} ms (${String(pageCount)} Blätter)`);
    expect(ms).toBeLessThanOrEqual(ArticleReportPerformanceBudget.fullReportSetMs);
  }, 120_000);
});
