/** Druckdialog (ADR 0092): `print`. */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  DocumentState,
  EcadError,
  EcadPrintApi,
  EntityId,
  LanguageCode,
  PrinterChoice,
  ProjectInfo,
  ReportPageSet,
} from '@ecad/core/contracts';
import { projectImageHashes } from '../exchange/exportImages';
import type { SheetInput } from '../exchange/exportSheets';
import { onOutputRequest, type OutputHostProps } from '../output/outputHost';
import { OutputLanguageDialog } from '../translations/OutputLanguageDialog';
import {
  hasTargetLanguages,
  outputDocument,
  type OutputDocument,
} from '../translations/outputDocument';
import { Modal } from '../ui/Modal';
import { useLatest } from '../ui/useLatest';
import { PrintDialog, type PrintSubmit } from './PrintDialog';
import { runPrint } from './printJob';

export interface PrintHostProps extends OutputHostProps {
  /** Sicht auf den DocumentAdapter. */
  readonly source: { readonly state: DocumentState | null };
  readonly getProjectInfo: () => ProjectInfo | null;
  /** Vollständig berechnete Berichtsseiten in der Ausgabesprache; `null` ohne Berichte oder bei Fehler. */
  readonly computeReportPages: (
    output: OutputDocument,
  ) => ReportPageSet | null | Promise<ReportPageSet | null>;
  readonly describe: (error: EcadError) => string;
  readonly onMessage: (message: { readonly text: string; readonly kind: 'error' | 'info' }) => void;
}

type View =
  | { readonly type: 'language'; readonly state: DocumentState; readonly info: ProjectInfo }
  | {
      readonly type: 'dialog';
      readonly input: SheetInput;
      readonly set: ReportPageSet | null;
      readonly state: DocumentState;
      readonly printers: readonly PrinterChoice[];
      readonly pageId: EntityId | null;
    }
  | {
      readonly type: 'progress';
      readonly done: number;
      readonly total: number;
      /** Ziel „Drucker“, alle Blätter übergeben. */
      readonly sending: boolean;
    };

export function PrintHost(props: PrintHostProps) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<View | null>(null);
  const latest = useLatest(props);
  const busy = useRef(false);
  const cancel = useRef(new AbortController());
  /** Als Funktion: „Abbrechen“ setzt den Wert, während gewartet wird. */
  const wasCancelled = (): boolean => cancel.current.signal.aborted;

  const open = async (state: DocumentState, choice: LanguageCode | null): Promise<void> => {
    const { getProjectInfo, computeReportPages, source, onMessage } = latest.current;
    const api = latest.current.api.print;
    if (api === undefined || busy.current) return;
    busy.current = true;
    cancel.current = new AbortController();
    setView({ type: 'progress', done: 0, total: 0, sending: false });
    try {
      const output = outputDocument(
        state,
        getProjectInfo(),
        choice,
        i18n.language === 'en' ? 'en' : 'de',
      );
      const fixed = output.code === null ? t : i18n.getFixedT(output.language);
      const input: SheetInput = {
        state: output.state,
        projectInfo: output.projectInfo,
        language: output.language,
        textLanguage: output.textLanguage,
        translate: (key) => fixed(key),
      };
      const before = source.state;
      const set = await computeReportPages(output);
      const listed = await api.listPrinters(undefined);
      // Abgebrochen oder inzwischen ein anderer Stand.
      if (wasCancelled() || latest.current.source.state !== before) {
        setView(null);
        return;
      }
      if (set === null && output.state.reportDefinitions.size > 0) {
        setView(null);
        onMessage({ text: t('exchange.export.reportsFailed'), kind: 'error' });
        return;
      }
      setView({
        type: 'dialog',
        input,
        set,
        state,
        printers: listed.ok ? listed.value : [],
        pageId: latest.current.controller?.pageId ?? null,
      });
    } catch (cause) {
      setView(null);
      onMessage({ text: cause instanceof Error ? cause.message : '', kind: 'error' });
    } finally {
      busy.current = false;
    }
  };

  const print = async (
    api: EcadPrintApi,
    state: DocumentState,
    request: PrintSubmit,
  ): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    cancel.current = new AbortController();
    const toPrinter = request.target.type === 'printer';
    const total = request.jobs.reduce((sum, job) => sum + job.sheets.length, 0);
    setView({ type: 'progress', done: 0, total, sending: false });
    const outcome = await runPrint(
      api,
      { ...request, imageHashes: projectImageHashes(state) },
      {
        isCancelled: wasCancelled,
        signal: cancel.current.signal,
        onProgress: (done) => {
          // Nach „Abbrechen“ bleibt das Fenster zu.
          if (wasCancelled()) return;
          setView({ type: 'progress', done, total, sending: toPrinter && done === total });
        },
      },
    );
    busy.current = false;
    setView(null);
    const { onMessage, describe } = latest.current;
    if (outcome.status === 'done') {
      const sent = t(toPrinter ? 'print.sent' : 'print.fileDone', { count: outcome.printedSheets });
      const broken =
        outcome.brokenImages === undefined
          ? ''
          : ` · ${t('images.brokenInOutput', { count: outcome.brokenImages })}`;
      onMessage({ text: sent + broken, kind: 'info' });
    } else if (outcome.status === 'cancelled') {
      const sent = outcome.printedSheets;
      const text =
        sent === undefined ? t('print.cancelled') : t('print.cancelledWithCount', { count: sent });
      onMessage({ text, kind: 'info' });
    } else {
      const reason = outcome.error.params?.['reason'];
      // Die Texte des Exports sprächen vom Export.
      const text =
        reason === 'exportBusy' || reason === 'exportExpired'
          ? t(`print.reason.${reason}`)
          : describe(outcome.error);
      onMessage({ text: `${t('print.failed')} ${text}`, kind: 'error' });
    }
  };

  const openRef = useLatest(open);
  useEffect(
    () =>
      onOutputRequest((request) => {
        if (request.type !== 'print') return;
        const { source, getProjectInfo } = latest.current;
        const { state } = source;
        const info = getProjectInfo();
        if (state === null || info === null || busy.current) return;
        if (document.querySelector('[role="dialog"]') !== null) return;
        // Mit Zielsprachen erst die Sprache wählen.
        if (hasTargetLanguages(state)) setView({ type: 'language', state, info });
        else void openRef.current(state, null);
      }),
    [latest, openRef],
  );

  const close = (): void => {
    setView(null);
  };
  // Projekt geschlossen oder gewechselt: Der Dialog gehörte zum alten.
  const openProject = props.getProjectInfo()?.projectId;
  const ownProject =
    view?.type === 'language'
      ? view.info.projectId
      : view?.type === 'dialog'
        ? view.input.projectInfo?.projectId
        : openProject;
  if (view !== null && ownProject !== openProject) {
    close();
    return null;
  }
  if (view === null) return null;
  if (view.type === 'language') {
    return (
      <OutputLanguageDialog
        title={t('print.title')}
        state={view.state}
        projectInfo={view.info}
        onSubmit={(code) => {
          void open(view.state, code);
        }}
        onClose={close}
      />
    );
  }
  if (view.type === 'dialog') {
    return (
      <PrintDialog
        input={view.input}
        set={view.set}
        currentPageId={view.pageId}
        printers={view.printers}
        onPrint={(request) => {
          const api = props.api.print;
          if (api !== undefined) void print(api, view.state, request);
        }}
        onClose={close}
      />
    );
  }
  return (
    <Modal
      title={t('print.title')}
      testId="print-progress"
      onClose={() => {
        cancel.current.abort();
        close();
      }}
      cancelLabel={t('dialogs.cancel')}
    >
      <progress
        max={Math.max(1, view.total)}
        value={view.total === 0 || view.sending ? undefined : view.done}
      />
      <p aria-live="polite">
        {view.sending
          ? t('print.sending')
          : view.total === 0
            ? t('print.preparing')
            : t('print.progress', { done: view.done, total: view.total })}
      </p>
    </Modal>
  );
}
