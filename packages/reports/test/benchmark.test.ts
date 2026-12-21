import { describe, expect, it } from 'vitest';
import { ReportPerformanceBudget } from '@ecad/core';
import { buildGoldenTerminalCableDocument } from '@ecad/core/test-support';
import {
  buildConnectionList,
  buildTerminalPlan,
  formatReportTable,
  layoutReportPages,
} from '../src/index';
import { foerderbandContext } from './foerderband';
import { layoutContext } from './helpers';
import { replicate } from './replicate';

/**
 * Benchmark nach `ReportPerformanceBudget` (T9-4). Großes Projekt = Beispielprojekt „Förderband“ n-mal
 * kopiert (je Kopie eigene Funktion `=A<k>`, eigene Seiten, Betriebsmittel, Leisten, Kabel; Orte,
 * Potenziale, Typen und Symbole gemeinsam).
 * - Klemmenplan: 84 Kopien = 336 Leisten mit 2520 Einträgen (≥ 50 × 50) inkl. Tabelle und Seitenlayout.
 * - Verbindungsliste: 112 Kopien = 5040 Verbindungen inkl. Tabelle und Seitenlayout.
 * Gemessen wird der Bericht bei gegebenem `ReportBuildContext` (Netze/Verbindungen hat core mit eigenem
 * Budget), Median über mehrere Läufe.
 */
declare const console: { log(message: string): void };

const de = { language: 'de', decimalSeparator: ',' } as const;

function medianMs(runs: number, f: () => void): number {
  f(); // Aufwärmen
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    f();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)] ?? 0;
}

describe('Berichte – Benchmark (T9-4)', () => {
  it('Klemmenplan großes Projekt ≤ ReportPerformanceBudget.terminalPlanMs (Median)', () => {
    const ctx = foerderbandContext(replicate(buildGoldenTerminalCableDocument(), 84));
    const layout = layoutContext(undefined, ctx.state);
    const model = buildTerminalPlan(ctx);
    expect(model.strips).toHaveLength(336);
    expect(model.strips.reduce((n, s) => n + s.rows.length, 0)).toBe(84 * 31);
    let pages = 0;
    const ms = medianMs(5, () => {
      pages = layoutReportPages(formatReportTable(buildTerminalPlan(ctx), de), layout).length;
    });
    console.log(`Klemmenplan: ${ms.toFixed(1)} ms (336 Leisten, 2520 Einträge, ${pages} Seiten)`);
    expect(ms).toBeLessThanOrEqual(ReportPerformanceBudget.terminalPlanMs);
  });

  it('Verbindungsliste 5040 Verbindungen ≤ ReportPerformanceBudget.connectionListMs (Median)', () => {
    const ctx = foerderbandContext(replicate(buildGoldenTerminalCableDocument(), 112));
    const layout = layoutContext(undefined, ctx.state);
    expect(ctx.connections.connections).toHaveLength(112 * 45);
    let pages = 0;
    const ms = medianMs(5, () => {
      pages = layoutReportPages(formatReportTable(buildConnectionList(ctx), de), layout).length;
    });
    console.log(`Verbindungsliste: ${ms.toFixed(1)} ms (5040 Verbindungen, ${pages} Seiten)`);
    expect(ms).toBeLessThanOrEqual(ReportPerformanceBudget.connectionListMs);
  });
});
