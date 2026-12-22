import {
  computeConnectivity,
  createDocumentState,
  createPage,
  ok,
  reportDefinitionCommandFactories,
} from '@ecad/core';
import { buildGoldenCabinet, createSequentialIdGenerator } from '@ecad/core/test-support';
import type {
  DocumentState,
  EcadDocumentApi,
  EcadError,
  ReportPdfExportRequest,
} from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import ductList from '../../../../../packages/core/test/fixtures/m8/beispielschrank.duct-list.expected.json';
import labelList from '../../../../../packages/core/test/fixtures/m8/beispielschrank.label-list.expected.json';
import wiringList from '../../../../../packages/core/test/fixtures/m8/beispielschrank.wiring-list.expected.json';
import { DocumentAdapter } from '../document/DocumentAdapter';
import { exportCabinetPlanPdf, type CabinetPlanExportDeps } from './cabinetPlanExport';
import { ReportPageService } from './ReportPageService';
import {
  buildCabinetPlanPdfRequest,
  buildCsvExportRequest,
  type ReportInput,
} from './reportPipeline';

/** M8 T9: Exportanfrage des Aufbauplans, Schrankberichte im Desktop und ihre Aktualisierung. */

const projectInfo = {
  projectId: '00000000-0000-4000-8000-0000000000aa',
  name: 'Förderband',
  description: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  modifiedAt: '2026-01-01T00:00:00.000Z',
  createdWithAppVersion: '0.0.0',
};

function goldenState(): DocumentState {
  const r = createDocumentState(buildGoldenCabinet().snapshot);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

function input(state: DocumentState): ReportInput {
  return {
    state,
    connectivity: computeConnectivity(state),
    projectInfo,
    language: 'de',
    translate: (key) => key,
  };
}

function deps(
  state: DocumentState,
  result: { code: EcadError['code'] } | null = null,
): {
  deps: CabinetPlanExportDeps;
  requests: ReportPdfExportRequest[];
  messages: string[];
  errors: EcadError[];
} {
  const requests: ReportPdfExportRequest[] = [];
  const messages: string[] = [];
  const errors: EcadError[] = [];
  return {
    requests,
    messages,
    errors,
    deps: {
      reports: {
        exportPdf: (request) => {
          requests.push(request);
          return Promise.resolve(
            result === null
              ? ok(null)
              : { ok: false as const, error: { code: result.code, messageKey: 'x' } },
          );
        },
      },
      state,
      projectInfo,
      language: 'de',
      t: (key) => key,
      onMessage: (m) => messages.push(m.text),
      onError: (e) => errors.push(e),
    },
  };
}

describe('Aufbauplan als PDF', () => {
  it('nimmt genau die Seiten der Art cabinetLayout (A3 quer, Maße, Kennzeichen, Maßstab)', () => {
    const request = buildCabinetPlanPdfRequest(input(goldenState()), 'Aufbauplan');
    expect(request?.pages).toHaveLength(1);
    const [page] = request?.pages ?? [];
    expect(page?.pageId).toBe(buildGoldenCabinet().ids.page);
    expect([page?.sheetWidth, page?.sheetHeight]).toEqual([42_000, 29_700]);
    const texts = (page?.items ?? []).flatMap((i) =>
      i.commands.flatMap((c) => (c.op === 'text' ? [c.text] : [])),
    );
    for (const text of ['500', '700', '-K1']) expect(texts).toContain(text);
    expect(texts.some((t) => t.includes('1:5'))).toBe(true);
    expect(request?.bookmarks).toHaveLength(1);
    expect(request?.suggestedName).toBe('Aufbauplan_Förderband');
  });

  it('meldet Erfolg, fehlende Seite und Fehler; Abbruch bleibt still', async () => {
    const done = deps(goldenState());
    expect(await exportCabinetPlanPdf(done.deps)).toBe(true);
    expect(done.messages).toEqual(['reports.cabinetPlan.exported']);

    const empty = createDocumentState({
      ...buildGoldenCabinet().snapshot,
      pages: [],
      pageObjects: [],
    });
    if (!empty.ok) throw new Error('state');
    const none = deps(empty.value);
    expect(await exportCabinetPlanPdf(none.deps)).toBe(false);
    expect(none.requests).toHaveLength(0);
    expect(none.messages).toEqual(['reports.cabinetPlan.noPages']);

    const cancelled = deps(goldenState(), { code: 'CANCELLED' });
    expect(await exportCabinetPlanPdf(cancelled.deps)).toBe(false);
    expect([cancelled.messages, cancelled.errors]).toEqual([[], []]);

    const failed = deps(goldenState(), { code: 'VALIDATION_FAILED' });
    expect(await exportCabinetPlanPdf(failed.deps)).toBe(false);
    expect(failed.errors).toHaveLength(1);
  });
});

describe('Schrankberichte im Desktop', () => {
  const golden = [
    ['cabinetWiringList', wiringList],
    ['cabinetLabelList', labelList],
    ['cabinetDuctList', ductList],
  ] as const;

  for (const [kind, table] of golden) {
    it(`${kind}: CSV-Anfrage des Berichtsfensters gleich Golden`, () => {
      const request = buildCsvExportRequest(
        input(goldenState()),
        { kind, deviceIds: null },
        'excelDe',
      );
      expect(request.table).toEqual(table);
    });
  }

  it('Berichtsseiten folgen einer geänderten Artikelbreite', async () => {
    const { snapshot, ids } = buildGoldenCabinet();
    const api = {
      onReset: () => () => undefined,
      onFlushRequested: () => () => undefined,
      getSnapshot: () => Promise.resolve(ok(snapshot)),
      applyChanges: (r: { baseRevision: number }) =>
        Promise.resolve(ok({ revision: r.baseRevision + 1 })),
      flushCompleted: () => Promise.resolve(ok(null)),
    } as unknown as EcadDocumentApi;
    const adapter = new DocumentAdapter({
      api,
      generateId: createSequentialIdGenerator('00000000-0000-4000-8000-'),
      onError: () => undefined,
    });
    await adapter.load();
    adapter.execute(createPage({ title: 'x' }));
    for (const [kind] of golden) {
      adapter.execute(
        reportDefinitionCommandFactories.createDefinition({
          reportKind: kind,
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
    const service = new ReportPageService({
      source: adapter,
      getContext: () => ({ projectInfo, language: 'de' }),
      setTimer: () => 0,
      clearTimer: () => undefined,
    });
    service.start();
    const texts = (): string => JSON.stringify([...(service.getSnapshot().set?.pages ?? [])]);
    const before = texts();
    expect(before).toContain('-K1');

    const article = adapter.state?.articles.get(ids.articles['BWN-SC-9-24'] ?? '');
    if (article === undefined) throw new Error('Artikel fehlt');
    const changed = adapter.execute({
      labelKey: 'commands.moveObjects',
      prepare: () =>
        ok({
          changes: [
            {
              kind: 'article',
              id: article.id,
              before: article,
              after: { ...article, dimensions: { width: 6_000, height: 7_800, depth: 9_000 } },
            },
          ],
        }),
    });
    expect(changed.ok).toBe(true);
    expect(service.stale).toBe(true);
    service.ensureFresh();
    expect(texts()).not.toBe(before);
    service.dispose();
    adapter.dispose();
  });
});
