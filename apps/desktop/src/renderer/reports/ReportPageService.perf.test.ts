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
import { largeCabinetProject } from '../../../../../packages/reports/test/largeCabinet';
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
  /** Eingeplante Rückrufe ausführen, auch die Folgestücke; liefert die Dauer jedes Stücks. */
  const runTimers = (): number[] => {
    const slices: number[] = [];
    for (let t = timers.shift(); t !== undefined; t = timers.shift()) {
      if (t.cleared) continue;
      const t0 = performance.now();
      t.cb();
      slices.push(performance.now() - t0);
    }
    return slices;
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
  return { editor, service, commit, runTimers };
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

describe('Berichtsseiten in Stücken (M12, ADR 0076)', () => {
  it.each([
    ['Artikeln und Klemmen', (): ReturnType<typeof setup> => setup()],
    [
      'Schrankberichten (2000 Betriebsmittel, 500 platziert)',
      (): ReturnType<typeof setup> =>
        setup(largeCabinetProject(), ['cabinetWiringList', 'cabinetLabelList', 'cabinetDuctList']),
    ],
  ])(
    'kein Stück über 50 ms bei 500 Seiten mit %s',
    (_name, create) => {
      let longest = Number.POSITIVE_INFINITY;
      let count = 0;
      // Bester von drei Läufen: Pausen der Speicherbereinigung und fremde Last zählen nicht.
      for (let run = 0; run < 3 && longest > 50; run++) {
        const { service, runTimers } = create();
        const t0 = performance.now();
        service.refresh(true);
        const first = performance.now() - t0;
        const before = service.getSnapshot();
        const slices = [first, ...runTimers()];
        // Bis zum Ende blieb das bisherige Ergebnis stehen, dann steht das neue.
        expect(service.getSnapshot().revision).toBe(before.revision + 1);
        expect(service.stale).toBe(false);
        count = slices.length;
        longest = Math.min(longest, Math.max(...slices));
      }
      console.log(`Stücke: ${String(count)}, längstes ${longest.toFixed(1)} ms`);
      expect(count).toBeGreaterThan(5);
      expect(longest).toBeLessThanOrEqual(50);
    },
    120_000,
  );
});
