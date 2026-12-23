import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildLabelExchange } from '@ecad/core';
import {
  ExchangeMenuCommands,
  type Command,
  type DocumentState,
  type EcadError,
  type EcadExchangeApi,
  type EcadDocumentApi,
  type EntityId,
  type ExchangeMenuCommand,
  type ProjectInfo,
  type ReportPageSet,
} from '@ecad/core/contracts';
import { useLatest } from '../ui/useLatest';
import { DxfImportDialog } from './DxfImportDialog';
import { runExportJob, type ExportJob } from './exportJob';
import { ExportPagesDialog } from './ExportPagesDialog';
import { ExportProgressDialog } from './ExportProgressDialog';
import { safeName, type SheetInput } from './exportSheets';
import { LabelImportDialog } from './LabelImportDialog';
import { renderPng } from './png';
import { buildProjectPdfJob } from './projectExport';

export interface ExchangeHostProps {
  readonly api: {
    readonly exchange: EcadExchangeApi;
    readonly document: Pick<EcadDocumentApi, 'onMenuCommand'>;
  };
  /** Sicht auf den DocumentAdapter. */
  readonly source: { readonly state: DocumentState | null };
  /**
   * Seitensatz der Berichte, vollständig neu berechnet (nicht der Stand des Leerlaufs). `null`: keine
   * Definitionen oder Berechnung gescheitert.
   */
  readonly computeReportPages: () => ReportPageSet | null;
  readonly getProjectInfo: () => ProjectInfo | null;
  readonly getCurrentPageId: () => EntityId | null;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onMessage: (message: { readonly text: string; readonly kind: 'error' | 'info' }) => void;
  /** Tests ersetzen den Canvas. */
  readonly renderImage?: typeof renderPng;
}

type ExchangeDialog =
  | {
      readonly type: 'exportPages';
      readonly input: SheetInput;
      readonly set: ReportPageSet | null;
    }
  | { readonly type: 'importDxf'; readonly pageId: EntityId | null }
  | { readonly type: 'importLabels' };

interface Progress {
  readonly done: number;
  readonly total: number;
  readonly cancelling: boolean;
}

/** Menübefehle „Exportieren“ und „Importieren“ (M9) samt Dialogen. */
export function ExchangeHost(props: ExchangeHostProps) {
  const { t, i18n } = useTranslation();
  const { api, source } = props;
  const [dialog, setDialog] = useState<ExchangeDialog | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  /** Laufender Auftrag bzw. Aufruf; verhindert einen zweiten. */
  const busy = useRef(false);
  const cancelled = useRef(false);

  const info = (text: string): void => {
    props.onMessage({ text, kind: 'info' });
  };
  const failed = (error: EcadError): void => {
    if (error.code !== 'CANCELLED') {
      props.onMessage({ text: props.describe(error), kind: 'error' });
    }
  };

  /** Eingaben mit dem jetzigen Stand; spätere Änderungen wirken nicht. */
  const snapshot = (state: DocumentState): SheetInput => ({
    state,
    projectInfo: props.getProjectInfo(),
    language: i18n.language === 'en' ? 'en' : 'de',
    translate: (key) => t(key),
  });

  const reportSet = (state: DocumentState): ReportPageSet | null | undefined => {
    const set = props.computeReportPages();
    if (set !== null || state.reportDefinitions.size === 0) return set;
    props.onMessage({ text: t('exchange.export.reportsFailed'), kind: 'error' });
    return undefined;
  };

  const run = async (job: ExportJob): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    cancelled.current = false;
    setDialog(null);
    setProgress({ done: 0, total: job.sheets.length, cancelling: false });
    const outcome = await runExportJob(api.exchange, job, {
      isCancelled: () => cancelled.current,
      onProgress: (done, total) => {
        setProgress({ done, total, cancelling: cancelled.current });
      },
      renderPng: props.renderImage ?? renderPng,
    });
    busy.current = false;
    setProgress(null);
    if (outcome.status === 'done') {
      info(t('exchange.export.done', { total: outcome.fileCount }));
    } else if (outcome.status === 'cancelled') {
      info(
        outcome.writtenCount > 0
          ? t('exchange.export.cancelledWithFiles', { total: outcome.writtenCount })
          : t('exchange.export.cancelled'),
      );
    } else failed(outcome.error);
  };

  const once = async (task: () => Promise<void>): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    try {
      await task();
    } finally {
      busy.current = false;
    }
  };

  const handle = (command: ExchangeMenuCommand): void => {
    if (command === 'importProjectJson') {
      void once(async () => {
        const result = await api.exchange.importProjectJson();
        if (result.ok) info(t('exchange.json.imported'));
        else if (result.error.params?.['reason'] === 'builtinModify') {
          // Der allgemeine Text („können nicht geändert werden“) erklärt hier nichts.
          props.onMessage({ text: t('exchange.json.builtinDiffers'), kind: 'error' });
        } else failed(result.error);
      });
      return;
    }
    const { state } = source;
    if (state === null || busy.current) return;
    switch (command) {
      case 'exportProjectPdf': {
        const set = reportSet(state);
        if (set === undefined) return;
        const job = buildProjectPdfJob(snapshot(state), set);
        if (job === null) {
          props.onMessage({ text: t('exchange.export.noPages'), kind: 'error' });
        } else void run(job);
        break;
      }
      case 'exportPages': {
        const set = reportSet(state);
        if (set !== undefined) setDialog({ type: 'exportPages', input: snapshot(state), set });
        break;
      }
      case 'importDxf':
        setDialog({ type: 'importDxf', pageId: props.getCurrentPageId() });
        break;
      case 'importLabels':
        setDialog({ type: 'importLabels' });
        break;
      case 'exportLabels':
        void once(async () => {
          const input = snapshot(state);
          const name = input.projectInfo?.name.trim() ?? '';
          const file = t('exchange.labels.fileName');
          const result = await api.exchange.exportLabels({
            model: buildLabelExchange(state, input.language),
            language: input.language,
            suggestedName: safeName(name === '' ? file : `${file}_${name}`),
          });
          if (result.ok) info(t('exchange.labels.exported'));
          else failed(result.error);
        });
        break;
      case 'exportProjectJson':
        void once(async () => {
          const result = await api.exchange.exportProjectJson();
          if (!result.ok) {
            failed(result.error);
            return;
          }
          const done = t('exchange.json.exported', {
            name: result.value.directoryName,
            written: result.value.writtenCount,
            unchanged: result.value.unchangedCount,
            removed: result.value.removedCount,
          });
          // M10: Die Stände freigegebener Revisionen liegen nur in der Projektdatei.
          const stored = [...state.revisions.values()].some((r) => r.stateChecksum !== null);
          info(stored ? `${done} ${t('exchange.json.statesNotIncluded')}` : done);
        });
        break;
    }
  };

  const handleRef = useLatest(handle);
  useEffect(
    () =>
      api.document.onMenuCommand(({ command }) => {
        const known = ExchangeMenuCommands.find((c) => c === command);
        if (known === undefined || document.querySelector('[role="dialog"]') !== null) return;
        handleRef.current(known);
      }),
    [api, handleRef],
  );

  const close = (): void => {
    setDialog(null);
  };

  if (progress !== null) {
    return (
      <ExportProgressDialog
        {...progress}
        onCancel={() => {
          cancelled.current = true;
          setProgress((p) => (p === null ? null : { ...p, cancelling: true }));
        }}
      />
    );
  }
  const { state } = source;
  if (dialog === null || state === null) return null;
  switch (dialog.type) {
    case 'exportPages':
      return (
        <ExportPagesDialog
          input={dialog.input}
          set={dialog.set}
          currentPageId={props.getCurrentPageId()}
          onExport={(job) => void run(job)}
          onClose={close}
        />
      );
    case 'importDxf':
      return (
        <DxfImportDialog
          api={api.exchange}
          state={state}
          pageId={dialog.pageId}
          projectInfo={props.getProjectInfo()}
          execute={props.execute}
          describe={props.describe}
          onClose={close}
        />
      );
    case 'importLabels':
      return (
        <LabelImportDialog
          api={api.exchange}
          state={state}
          execute={props.execute}
          describe={props.describe}
          onClose={close}
        />
      );
  }
}
