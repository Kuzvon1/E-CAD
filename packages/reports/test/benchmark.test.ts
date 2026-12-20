import { describe, expect, it } from 'vitest';
import { ReportPerformanceBudget } from '@ecad/core';
import type { DocumentSnapshot, EntityId } from '@ecad/core';
import { buildGoldenTerminalCableDocument } from '@ecad/core/test-support';
import {
  buildConnectionList,
  buildTerminalPlan,
  formatReportTable,
  layoutReportPages,
} from '../src/index';
import { foerderbandContext } from './foerderband';
import { layoutContext } from './helpers';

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

function replicate(base: DocumentSnapshot, copies: number): DocumentSnapshot {
  const fn = base.structureNodes.find((n) => n.aspect === 'function');
  if (fn === undefined) throw new Error('Funktion fehlt');
  const own = new Set<EntityId>([
    fn.id,
    ...base.pages.map((p) => p.id),
    ...base.pageObjects.map((o) => o.id),
    ...base.devices.map((d) => d.id),
    ...base.terminalStrips.map((s) => s.id),
    ...base.stripEntries.map((e) => e.id),
    ...base.terminalBridges.map((b) => b.id),
    ...base.cables.map((c) => c.id),
    ...base.cableCores.map((c) => c.id),
  ]);
  const ownIds = [...own];
  const parts = {
    structureNodes: [fn],
    pages: base.pages,
    pageObjects: base.pageObjects,
    devices: base.devices,
    terminalStrips: base.terminalStrips,
    stripEntries: base.stripEntries,
    terminalBridges: base.terminalBridges,
    cables: base.cables,
    cableCores: base.cableCores,
  };
  const template = JSON.stringify(parts);
  const out: { [K in keyof typeof parts]: (typeof parts)[K][number][] } = {
    structureNodes: [],
    pages: [],
    pageObjects: [],
    devices: [],
    terminalStrips: [],
    stripEntries: [],
    terminalBridges: [],
    cables: [],
    cableCores: [],
  };
  for (let k = 0; k < copies; k++) {
    const map = new Map<string, string>();
    ownIds.forEach((id, i) => {
      map.set(
        id,
        `${(k + 1).toString(16).padStart(8, '0')}-0000-4000-8000-${(i + 1).toString(16).padStart(12, '0')}`,
      );
    });
    const copy = JSON.parse(template, (_key, v: unknown) =>
      typeof v === 'string' ? (map.get(v) ?? v) : v,
    ) as typeof parts;
    for (const key of Object.keys(out) as (keyof typeof out)[]) {
      (out[key] as unknown[]).push(...(copy[key] as readonly unknown[]));
    }
    const node = out.structureNodes.at(-1);
    if (node !== undefined) {
      out.structureNodes[out.structureNodes.length - 1] = {
        ...node,
        code: `A${String(k + 1)}`,
        sortOrder: k + 1,
      };
    }
  }
  return {
    ...base,
    ...out,
    structureNodes: [...base.structureNodes.filter((n) => n.id !== fn.id), ...out.structureNodes],
    terminalBridges: out.terminalBridges.map((b) => ({ ...b, entryIds: [...b.entryIds].sort() })),
  };
}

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
