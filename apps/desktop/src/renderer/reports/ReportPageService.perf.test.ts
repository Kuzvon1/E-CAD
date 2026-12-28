import {
  computeConnectivity,
  createDocumentEditor,
  createDocumentState,
  createObjects,
  moveObjects,
  reportDefinitionCommandFactories,
  updateObjects,
} from '@ecad/core';
import type { Command, ConnectivityModel, DocumentState, ReportKind } from '@ecad/core/contracts';
import { buildGoldenArticleDocument } from '@ecad/core/test-support';
import { describe, expect, it } from 'vitest';
import { buildLoadSnapshot } from '../../../e2e/m12-load.fixture';
import { replicate } from '../../../../../packages/reports/test/replicate';
import { buildReportPageSetSteps } from '@ecad/reports';
import { reportBackend } from './reportBackend';
import { ReportPageService } from './ReportPageService';

declare const console: { log(message: string): void };

/**
 * M6 Review W3: Zeit je Commit im Aktualisierungsdienst (500 Projektseiten, Standardberichte,
 * Berichtsbereich offen). Bester von mehreren Läufen.
 */
function setup(
  snapshot = replicate(buildGoldenArticleDocument(), 250),
  extra: readonly ReportKind[] = [],
) {
  const initial = createDocumentState(snapshot);
  if (!initial.ok) throw new Error('state');
  let counter = 0;
  const editor = createDocumentEditor(initial.value, {
    generateId: () => `99999999-0000-4000-8000-${String(++counter).padStart(12, '0')}`,
  });
  const run = (command: Command): void => {
    const r = editor.execute(command);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
  };
  run(reportDefinitionCommandFactories.createDefaultDefinitions());
  for (const reportKind of extra) {
    run(
      reportDefinitionCommandFactories.createDefinition({
        reportKind,
        section: 'back',
        title: '',
        templateId: null,
        filter: {},
        pageFormat: null,
        orientation: null,
        frameTemplateId: null,
        designationPrefix: '',
      }),
    );
  }

  let builds = 0;
  let serviceMs = 0;
  let connectivity: { state: DocumentState; model: ConnectivityModel } | null = null;
  const timers: { cb: () => void; cleared: boolean }[] = [];
  const timed = <A extends unknown[]>(f: (...args: A) => void) => {
    return (...args: A): void => {
      const t0 = performance.now();
      f(...args);
      serviceMs += performance.now() - t0;
    };
  };
  const build = reportBackend.buildReportPageSet;
  const service = new ReportPageService({
    source: {
      subscribe: (l) => editor.onStateChanged(timed(l)),
      onStateDelta: (l) => editor.onStateChanged(timed(l)),
      get state() {
        return editor.getState();
      },
      // wie der Adapter: Netze liegen für die Zeichenfläche schon vor und zählen nicht zum Berichtsdienst
      get connectivity() {
        connectivity ??= {
          state: editor.getState(),
          model: computeConnectivity(editor.getState()),
        };
        return connectivity.model;
      },
      generation: 1,
    },
    getContext: () => ({ projectInfo: null, language: 'de' }),
    backend: {
      ...reportBackend,
      buildReportPageSet:
        build === null
          ? null
          : (...args) => {
              builds++;
              return build(...args);
            },
      buildReportPageSetSteps: (...args) => {
        builds++;
        return buildReportPageSetSteps(...args);
      },
    },
    onError: (cause) => {
      throw cause;
    },
    setTimer: (cb) => {
      const t = { cb, cleared: false };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      (h as { cleared: boolean }).cleared = true;
    },
  });
  /** Beginn und Ende jedes ausgeführten Rückrufs. */
  const windows: [number, number][] = [];
  /** Eingeplante Rückrufe ausführen, auch die Folgestücke. */
  const runTimers = (): void => {
    for (let t = timers.shift(); t !== undefined; t = timers.shift()) {
      if (t.cleared) continue;
      const t0 = performance.now();
      t.cb();
      windows.push([t0, performance.now()]);
    }
  };
  service.start();
  service.setDemand('tree', true);

  /** Ein Commit samt ausgelöster Berechnung; liefert die Zeit im Dienst und die Zahl der Berechnungen. */
  const commit = (command: Command): { ms: number; builds: number } => {
    const before = builds;
    serviceMs = 0;
    run(command);
    timed(() => {
      runTimers();
    })();
    return { ms: serviceMs, builds: builds - before };
  };
  return { editor, service, commit, runTimers, windows };
}

describe('Berichtsseiten – Zeit je Commit (W3)', () => {
  it('Textänderung im großen Projekt löst keine Neuberechnung aus', () => {
    const { editor, service, commit } = setup();
    const pageId = [...editor.getState().pages.keys()][0] ?? '';
    const created = commit(
      createObjects([
        {
          kind: 'text',
          pageId,
          position: { x: 2000, y: 2000 },
          content: 'Hinweis',
          height: 350,
          rotation: 0,
          hAlign: 'left',
          vAlign: 'baseline',
          font: 'standard',
          color: null,
        },
      ]),
    );
    expect(created.builds).toBe(0);
    const objects = [...editor.getState().pageObjects.values()];
    const text = objects.find((o) => o.kind === 'text');
    const symbol = objects.find((o) => o.kind === 'symbol');
    if (text === undefined || symbol === undefined) throw new Error('Objekte fehlen');

    let textMs = Number.POSITIVE_INFINITY;
    let symbolMs = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 5; i++) {
      const t = commit(updateObjects([{ id: text.id, patch: { content: `Text ${String(i)}` } }]));
      expect(t.builds).toBe(0);
      textMs = Math.min(textMs, t.ms);
    }
    for (let i = 0; i < 3; i++) {
      const s = commit(moveObjects([symbol.id], 500, 0));
      expect(s.builds).toBe(1);
      symbolMs = Math.min(symbolMs, s.ms);
    }
    console.log(
      `W3 (${String(service.order?.entries.length)} Blätter): Text ${textMs.toFixed(2)} ms, ` +
        `Symbol verschieben (mit Neuberechnung) ${symbolMs.toFixed(1)} ms`,
    );
    expect(textMs).toBeLessThan(symbolMs / 10);
  }, 120_000);
});

/** Ein Stück: Dauer und darin enthaltene Pausen der Speicherbereinigung. */
interface Slice {
  readonly ms: number;
  readonly gc: number;
}

describe('Berichtsseiten in Stücken (M12, ADR 0076)', () => {
  it.each([
    ['500 Seiten mit Artikeln und Klemmen', (): ReturnType<typeof setup> => setup()],
    [
      'dem Lastprojekt (500 Seiten, 76 500 Objekte) samt Schrankberichten',
      (): ReturnType<typeof setup> =>
        setup(buildLoadSnapshot(500), ['cabinetWiringList', 'cabinetLabelList', 'cabinetDuctList']),
    ],
  ])(
    'kein Stück über 50 ms bei %s',
    async (_name, create) => {
      const pauses: { start: number; duration: number }[] = [];
      const observer = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          pauses.push({ start: e.startTime, duration: e.duration });
        }
      });
      observer.observe({ entryTypes: ['gc'] });
      let best: Slice & { total: Slice; count: number } = {
        ms: Number.POSITIVE_INFINITY,
        gc: 0,
        total: { ms: 0, gc: 0 },
        count: 0,
      };
      // Bester von drei Läufen: fremde Last zählt nicht.
      for (let run = 0; run < 3 && best.ms > 50; run++) {
        const { service, runTimers, windows } = create();
        windows.length = 0;
        const before = service.getSnapshot();
        const start = performance.now();
        service.refresh(true);
        windows.push([start, performance.now()]);
        runTimers();
        // Bis zum Ende blieb das bisherige Ergebnis stehen, dann steht das neue.
        expect(service.getSnapshot().revision).toBe(before.revision + 1);
        expect(service.stale).toBe(false);
        // Die Einträge der Speicherbereinigung kommen nachträglich an.
        await new Promise((done) => setTimeout(done, 50));
        const slices = windows.map(([from, to]): Slice => {
          const gc = pauses
            .filter((p) => p.start >= from && p.start < to)
            .reduce((sum, p) => sum + p.duration, 0);
          return { ms: to - from, gc };
        });
        const work = Math.max(...slices.map((s) => s.ms - s.gc));
        const total = slices.reduce((a, b) => (b.ms > a.ms ? b : a));
        if (work < best.ms) best = { ms: work, gc: total.gc, total, count: slices.length };
      }
      observer.disconnect();
      console.log(
        `Stücke: ${String(best.count)}, längstes ohne Speicherbereinigung ${best.ms.toFixed(1)} ms; ` +
          `längstes gesamt ${best.total.ms.toFixed(1)} ms, davon Speicherbereinigung ${best.total.gc.toFixed(1)} ms`,
      );
      expect(best.count).toBeGreaterThan(5);
      expect(best.ms).toBeLessThanOrEqual(50);
    },
    240_000,
  );
});
