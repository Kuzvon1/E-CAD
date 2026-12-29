import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { updateSettings } from '@ecad/core';
import {
  CsvDialects,
  PageFormatIds,
  PageOrientations,
  ReportKinds,
  type ChangeSet,
  type Command,
  type CsvDialect,
  type EcadError,
  type EcadRendererApiM9,
  type EcadRendererApiM3,
  type EcadResult,
  type EntityId,
  type Layer,
  type ProjectInfo,
  type ProjectPageOrder,
  type ReportKind,
  type ReportSettings,
} from '@ecad/core/contracts';
import { displayListToJson } from '@ecad/render';
import { reportTableToXlsx } from '@ecad/reports';
import type { EcadDesktopApi } from '../../shared/reportPreferences';
import { DefaultCsvDialect } from '../../shared/reportPreferences';
import {
  hasTargetLanguages,
  nameWithLanguage,
  outputCode,
  outputDocument,
} from '../translations/outputDocument';
import { languageLabel } from '../translations/languages';
import { OutputLanguageSelect } from '../translations/OutputLanguageSelect';
import { useLatest } from '../ui/useLatest';
import { useRegionFocus } from '../ui/useRegionFocus';
import { usePageKeyClaim } from '../navigation/pageKeys';
import { exportCabinetPlanPdf } from './cabinetPlanExport';
import { hashText } from './hashText';
import { ReportPreviewCanvas } from './ReportPreviewCanvas';
import {
  buildCsvExportRequest,
  buildPdfExportRequest,
  buildSchematicPdfRequest,
  suggestedReportName,
  cabinetPlanPages,
  hasReportFilter,
  reportFilterOptions,
} from './reportPipeline';
import { ReportSession, type ReportDocumentSource } from './ReportSession';
import './reports.css';

/** Menübefehle des Berichtsfensters (`TerminalCableMenuCommands`, Integration T10). */
export const ReportMenuCommands = ['showReports', 'exportReportPdf', 'exportReportCsv'] as const;
export type ReportMenuCommand = (typeof ReportMenuCommands)[number];

export function isReportMenuCommand(command: string): command is ReportMenuCommand {
  return ReportMenuCommands.some((c) => c === command);
}

export interface ReportWindowProps {
  /**
   * `window.ecad`. Typ der App bis zur Umstellung auf `EcadDesktopApi` noch `EcadRendererApiM3`; fehlen
   * `reports`/`setCsvDialect` (Tests mit Attrappen), bleibt der Export gesperrt.
   */
  readonly api: EcadRendererApiM3 | EcadDesktopApi;
  readonly adapter: ReportDocumentSource & {
    execute(command: Command): EcadResult<ChangeSet>;
  };
  readonly projectInfo: ProjectInfo | null;
  /** M6: Seitenreihenfolge samt Berichtsseiten aus dem Aktualisierungsdienst. */
  readonly getPageOrder?: (() => ProjectPageOrder | null) | undefined;
  /** Seitenreihenfolge vor einem Export nachrechnen; `true`, wenn sie veraltet war. */
  readonly refreshPageOrder?: (() => Promise<boolean>) | undefined;
  readonly onError: (error: EcadError) => void;
}

export function hasReportApi(api: EcadRendererApiM3 | EcadDesktopApi): api is EcadDesktopApi {
  return 'reports' in api && 'setCsvDialect' in api;
}

export { hashText };

/**
 * Berichtsfenster (M5 T11): Bericht wählen, Vorschau blättern, live neu berechnen, PDF/CSV exportieren,
 * Berichtseinstellungen des Projekts und CSV-Dialekt der App. Nicht modal, damit Leisten-/Kabelfenster
 * daneben bedienbar bleiben. Öffnet sich über die Menübefehle `showReports`/`exportReport*`.
 */
export function ReportWindow({
  api,
  adapter,
  projectInfo,
  getPageOrder,
  refreshPageOrder,
  onError,
}: ReportWindowProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? ('en' as const) : ('de' as const);
  /** M10: gewählte Ausgabesprache; `null` = Vorgabe (Quellsprache). */
  const [choice, setChoice] = useState<string | null>(null);
  const contextRef = useLatest({
    projectInfo,
    language,
    t,
    i18n,
    getPageOrder,
    refreshPageOrder,
    choice,
  });
  const onErrorRef = useLatest(onError);

  const session = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs -- die Rückrufe laufen erst nach dem Rendern
      new ReportSession({
        source: adapter,
        getContext: () => ({
          projectInfo: contextRef.current.projectInfo,
          language: contextRef.current.language,
          translate: (key) => contextRef.current.t(key),
          pageOrder: contextRef.current.getPageOrder?.() ?? undefined,
          outputView: (input) => {
            const output = outputDocument(
              input.state,
              input.projectInfo,
              contextRef.current.choice,
              input.language,
            );
            if (output.code === null) return input;
            const fixed = contextRef.current.i18n.getFixedT(output.language);
            return {
              ...input,
              state: output.state,
              projectInfo: output.projectInfo,
              language: output.language,
              textLanguage: output.textLanguage,
              translate: (key) => fixed(key),
            };
          },
        }),
        onError: (cause) => {
          api.log.write('error', 'report computation failed', { cause: String(cause) });
        },
      }),
    [adapter, api, contextRef],
  );
  useEffect(
    () => () => {
      session.dispose();
    },
    [session],
  );
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { open, preview, kind, deviceIds } = snapshot;

  const [pageIndex, setPageIndex] = useState(0);
  const [fitSignal, setFitSignal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  // Zähler erfolgreicher Exporte: eindeutiges Fertig-Signal für E2E (`data-export-seq` am Fenster), da die
  // Statuszeile nach einem Export stehen bleibt und gleiche Exporte denselben Text haben.
  const [exportSeq, setExportSeq] = useState(0);
  const [dialect, setDialect] = useState<CsvDialect>(DefaultCsvDialect);
  const dialectRef = useLatest(dialect);

  // Sprache oder Projektname geändert → Seiten (Schriftfeld, Texte) neu berechnen.
  useEffect(() => {
    session.recompute();
  }, [session, language, choice, projectInfo?.name, projectInfo?.description]);

  const pageCount = preview?.pages.length ?? 0;
  const current = Math.min(pageIndex, Math.max(0, pageCount - 1));
  const page = preview?.pages[current] ?? null;
  const layout = preview?.layouts[current] ?? null;

  const goTo = useCallback((index: number) => {
    setPageIndex(index);
    setFitSignal((n) => n + 1);
  }, []);

  const exportReport = useCallback(
    async (format: 'pdf' | 'csv' | 'xlsx' | 'schematic') => {
      if (!session.getSnapshot().open) return;
      // Ausgegeben wird der jetzige Stand: eine laufende oder ausstehende Berechnung zuerst beenden.
      if ((await contextRef.current.refreshPageOrder?.()) === true) session.recompute();
      await session.ready();
      const input = session.input();
      const snap = session.getSnapshot();
      if (input === null || snap.preview === null || !hasReportApi(api)) return;
      setBusy(true);
      setStatus(null);
      const code = outputCode(session.getSnapshot().state, contextRef.current.choice);
      const named = <T extends { readonly suggestedName: string }>(request: T): T => ({
        ...request,
        suggestedName: nameWithLanguage(request.suggestedName, code),
      });
      try {
        const result =
          format === 'xlsx'
            ? await (api as unknown as EcadRendererApiM9).exchange.exportXlsx(
                named({
                  sheet: reportTableToXlsx(snap.preview.table),
                  suggestedName: suggestedReportName(
                    snap.preview.table,
                    input.projectInfo?.name ?? null,
                  ),
                }),
              )
            : format === 'schematic'
              ? await api.reports.exportPdf(
                  named(buildSchematicPdfRequest(input, input.translate('reports.schematicTitle'))),
                )
              : format === 'pdf'
                ? await api.reports.exportPdf(named(buildPdfExportRequest(input, snap.preview)))
                : await api.reports.exportCsv(
                    named(
                      buildCsvExportRequest(
                        input,
                        { kind: snap.kind, deviceIds: snap.deviceIds },
                        dialectRef.current,
                      ),
                    ),
                  );
        if (result.ok) {
          setExportSeq((n) => n + 1);
          const done = contextRef.current.t('reports.exported', {
            name:
              format === 'schematic'
                ? contextRef.current.t('reports.schematicTitle')
                : contextRef.current.t(`reports.kinds.${snap.kind}`),
          });
          setStatus(
            code === null
              ? done
              : contextRef.current.t('translations.output.done', {
                  message: done,
                  language: languageLabel(code, contextRef.current.i18n.language),
                }),
          );
        } else if (result.error.code !== 'CANCELLED') {
          onErrorRef.current(result.error);
        }
      } finally {
        setBusy(false);
      }
    },
    [api, session, contextRef, onErrorRef, dialectRef],
  );

  const show = useCallback(() => {
    if (!session.getSnapshot().open) {
      setPageIndex(0);
      setFitSignal((n) => n + 1);
      if (hasReportApi(api)) {
        void api.settings.get().then((r) => {
          if (r.ok) setDialect(r.value.csvDialect);
        });
      }
    }
    session.open();
  }, [api, session]);

  // Menübefehle (Integration T10: `TerminalCableMenuCommands`).
  useEffect(
    () =>
      api.document.onMenuCommand(({ command }) => {
        const name: string = command;
        if (!isReportMenuCommand(name)) return;
        show();
        if (name === 'exportReportPdf') void exportReport('pdf');
        if (name === 'exportReportCsv') void exportReport('csv');
      }),
    [api, show, exportReport],
  );

  const close = useCallback(() => {
    session.close();
    setStatus(null);
  }, [session]);

  const state = snapshot.state;
  const layers = useMemo<readonly Layer[]>(
    () => (state === null ? [] : [...state.layers.values()]),
    [state?.layers], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const filterOptions = useMemo(
    () => (state === null ? [] : reportFilterOptions(state, kind)),
    // Leisten/Kabel/Kennzeichen ändern sich selten; neu bei jedem neuen Zustand ist billig genug.
    [state, kind],
  );
  /** M8: Aufbauplan (alle Seiten der Art `cabinetLayout`). */
  const exportCabinetPlan = useCallback(async () => {
    const input = session.input();
    if (input === null || !hasReportApi(api)) return;
    setBusy(true);
    setStatus(null);
    try {
      const code = outputCode(session.getSnapshot().state, contextRef.current.choice);
      const written = await exportCabinetPlanPdf({
        reports: {
          exportPdf: (request) =>
            api.reports.exportPdf({
              ...request,
              suggestedName: nameWithLanguage(request.suggestedName, code),
            }),
        },
        textLanguage: input.textLanguage,
        state: input.state,
        projectInfo: input.projectInfo,
        language: input.language,
        t: input.translate,
        onMessage: (message) => {
          setStatus(message.text);
        },
        onError: onErrorRef.current,
      });
      if (written) setExportSeq((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }, [api, session, contextRef, onErrorRef]);

  const hasCabinetPlan = useMemo(
    () => state !== null && cabinetPlanPages(state).length > 0,
    [state],
  );
  const hash = useMemo(() => (page === null ? '' : hashText(displayListToJson(page))), [page]);
  const closeRef = useRegionFocus(open);
  const sectionRef = useRef<HTMLElement>(null);
  usePageKeyClaim(
    sectionRef,
    (direction) => {
      const next = current + direction;
      if (next >= 0 && next < pageCount) goTo(next);
    },
    open,
  );

  if (!open) return null;

  const canExport = hasReportApi(api);

  const reportSettings: ReportSettings | null = state?.settings.reports ?? null;
  const changeSettings = (patch: Partial<ReportSettings>): void => {
    if (reportSettings === null) return;
    const result = adapter.execute(updateSettings({ reports: { ...reportSettings, ...patch } }));
    if (!result.ok) onError(result.error);
  };
  const changeDialect = (next: CsvDialect): void => {
    setDialect(next);
    if (!hasReportApi(api)) return;
    void api.setCsvDialect(next).then((r) => {
      if (!r.ok) onError(r.error);
    });
  };
  const templates = state === null ? [] : [...state.titleBlockTemplates.values()];
  const selectedDevice = deviceIds?.[0] ?? '';

  return (
    <section
      className="report-window"
      // Bewusst kein role="dialog": nicht modal, Editor-Menübefehle (Strg+Z …) bleiben wirksam.
      role="region"
      aria-label={t('reports.title')}
      data-testid="report-window"
      ref={sectionRef}
      data-export-seq={exportSeq}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}
    >
      <header className="report-window-header">
        <h2>{t('reports.title')}</h2>
        <button type="button" data-testid="report-close" ref={closeRef} onClick={close}>
          {t('reports.close')}
        </button>
      </header>
      <div className="report-window-toolbar">
        <label>
          {t('reports.report')}
          <select
            data-testid="report-kind"
            value={kind}
            onChange={(event) => {
              setPageIndex(0);
              setFitSignal((n) => n + 1);
              session.setKind(event.target.value as ReportKind);
            }}
          >
            {ReportKinds.filter((k) => k !== 'revisionComparison').map((k) => (
              <option key={k} value={k}>
                {t(`reports.kinds.${k}`)}
              </option>
            ))}
          </select>
        </label>
        {!hasReportFilter(kind) ? null : (
          <label>
            {t('reports.filter')}
            <select
              data-testid="report-filter"
              value={selectedDevice}
              onChange={(event) => {
                setPageIndex(0);
                setFitSignal((n) => n + 1);
                const id: EntityId = event.target.value;
                session.setDeviceIds(id === '' ? null : [id]);
              }}
            >
              <option value="">{t('reports.filterAll')}</option>
              {filterOptions.map((o) => (
                <option key={o.deviceId} value={o.deviceId}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="report-window-paging">
          <button
            type="button"
            data-testid="report-prev"
            aria-label={t('reports.previousPage')}
            title={t('reports.previousPage')}
            disabled={current <= 0}
            onClick={() => {
              goTo(current - 1);
            }}
          >
            ◀
          </button>
          <span data-testid="report-page-label">
            {t('reports.page', { index: pageCount === 0 ? 0 : current + 1, count: pageCount })}
          </span>
          <button
            type="button"
            data-testid="report-next"
            aria-label={t('reports.nextPage')}
            title={t('reports.nextPage')}
            disabled={current >= pageCount - 1}
            onClick={() => {
              goTo(current + 1);
            }}
          >
            ▶
          </button>
          <button
            type="button"
            data-testid="report-fit"
            onClick={() => {
              setFitSignal((n) => n + 1);
            }}
          >
            {t('reports.zoomToFit')}
          </button>
        </span>
        <span className="report-window-export">
          <button
            type="button"
            data-testid="report-export-pdf"
            disabled={busy || preview === null || !canExport}
            onClick={() => void exportReport('pdf')}
          >
            {t('reports.exportPdf')}
          </button>
          <button
            type="button"
            data-testid="report-export-csv"
            disabled={busy || preview === null || !canExport || kind === 'coverSheet'}
            onClick={() => void exportReport('csv')}
          >
            {t('reports.exportCsv')}
          </button>
          {!('exchange' in api) ? null : (
            <button
              type="button"
              data-testid="report-export-xlsx"
              disabled={busy || preview === null || !canExport || kind === 'coverSheet'}
              onClick={() => void exportReport('xlsx')}
            >
              {t('reports.exportXlsx')}
            </button>
          )}
          <button
            type="button"
            data-testid="report-export-schematic-pdf"
            disabled={busy || preview === null || !canExport}
            title={t('reports.exportSchematicPdfHint')}
            onClick={() => void exportReport('schematic')}
          >
            {t('reports.exportSchematicPdf')}
          </button>
          {!hasCabinetPlan ? null : (
            <button
              type="button"
              data-testid="report-export-cabinet-pdf"
              disabled={busy || !canExport}
              title={t('reports.cabinetPlan.hint')}
              onClick={() => void exportCabinetPlan()}
            >
              {t('reports.cabinetPlan.export')}
            </button>
          )}
        </span>
      </div>
      {state === null || projectInfo === null || !hasTargetLanguages(state) ? null : (
        <div className="report-window-language">
          <OutputLanguageSelect
            state={state}
            projectInfo={projectInfo}
            value={outputCode(state, choice) ?? state.settings.languages.source}
            onChange={(next) => {
              setPageIndex(0);
              setFitSignal((n) => n + 1);
              setStatus(null);
              setChoice(next);
            }}
          />
        </div>
      )}
      <div
        className="report-window-page-title"
        data-testid="report-page-title"
        data-page-index={current}
        data-page-count={pageCount}
        data-display-list-hash={hash}
      >
        {preview === null ? t('reports.noProject') : (layout?.title ?? '')}
      </div>
      <ReportPreviewCanvas
        page={page}
        layers={layers}
        fitSignal={fitSignal}
        onLog={(message, context) => {
          api.log.write('warn', message, context);
        }}
      />
      <details className="report-window-settings" data-testid="report-settings">
        <summary>{t('reports.settings.title')}</summary>
        <div className="report-window-settings-body">
          <label>
            {t('reports.settings.format')}
            <select
              data-testid="report-settings-format"
              value={reportSettings?.pageFormat ?? 'A3'}
              disabled={reportSettings === null}
              onChange={(event) => {
                const pageFormat = PageFormatIds.find((f) => f === event.target.value);
                if (pageFormat !== undefined) changeSettings({ pageFormat });
              }}
            >
              {PageFormatIds.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('reports.settings.orientation')}
            <select
              data-testid="report-settings-orientation"
              value={reportSettings?.orientation ?? 'landscape'}
              disabled={reportSettings === null}
              onChange={(event) => {
                const orientation = PageOrientations.find((o) => o === event.target.value);
                if (orientation !== undefined) changeSettings({ orientation });
              }}
            >
              {PageOrientations.map((o) => (
                <option key={o} value={o}>
                  {t(`reports.settings.${o}`)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('reports.settings.template')}
            <select
              data-testid="report-settings-template"
              value={reportSettings?.templateId ?? ''}
              disabled={reportSettings === null}
              onChange={(event) => {
                changeSettings({
                  templateId: event.target.value === '' ? null : event.target.value,
                });
              }}
            >
              <option value="">{t('reports.settings.templateDefault')}</option>
              {templates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('reports.settings.csvDialect')}
            <select
              data-testid="report-settings-csv-dialect"
              value={dialect}
              onChange={(event) => {
                const next = CsvDialects.find((d) => d === event.target.value);
                if (next !== undefined) changeDialect(next);
              }}
            >
              {CsvDialects.map((d) => (
                <option key={d} value={d}>
                  {t(`reports.settings.${d}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </details>
      {status === null ? null : (
        <p className="report-window-status" role="status" data-testid="report-status">
          {status}
        </p>
      )}
    </section>
  );
}
