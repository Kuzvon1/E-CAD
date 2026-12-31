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
import { languageLabel } from '../translations/languages';
import {
  hasTargetLanguages,
  nameWithLanguage,
  outputDocument,
  type OutputDocument,
} from '../translations/outputDocument';
import { OutputLanguageDialog } from '../translations/OutputLanguageDialog';
import { OutputLanguageSelect } from '../translations/OutputLanguageSelect';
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
   * Definitionen oder Berechnung gescheitert. `output`: in dessen Sprache.
   */
  readonly computeReportPages: (
    output: OutputDocument,
  ) => ReportPageSet | null | Promise<ReportPageSet | null>;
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
      /** Beim Öffnen festgehaltener Stand. */
      readonly state: DocumentState;
      readonly code: string | null;
    }
  | { readonly type: 'projectPdf'; readonly state: DocumentState }
  | { readonly type: 'importDxf'; readonly pageId: EntityId | null }
  | { readonly type: 'importLabels' };

interface Progress {
  readonly done: number;
  readonly total: number;
  readonly cancelling: boolean;
  readonly preparing?: boolean;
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
  const latestSource = useLatest(source);

  const info = (text: string): void => {
    props.onMessage({ text, kind: 'info' });
  };
  const failed = (error: EcadError): void => {
    if (error.code !== 'CANCELLED') {
      props.onMessage({ text: props.describe(error), kind: 'error' });
    }
  };

  const uiLanguage = i18n.language === 'en' ? 'en' : 'de';

  /** Eingaben mit dem jetzigen Stand in der gewählten Sprache; spätere Änderungen wirken nicht. */
  const prepare = (state: DocumentState, choice: string | null) => {
    const output = outputDocument(state, props.getProjectInfo(), choice, uiLanguage);
    const fixed = output.code === null ? t : i18n.getFixedT(output.language);
    const input: SheetInput = {
      state: output.state,
      projectInfo: output.projectInfo,
      language: output.language,
      textLanguage: output.textLanguage,
      translate: (key) => fixed(key),
    };
    return { output, input };
  };

  /** Als Funktion: „Abbrechen“ setzt den Wert, während gewartet wird. */
  const wasCancelled = (): boolean => cancelled.current;

  /** `undefined`: gescheitert oder abgebrochen; dann wird nichts exportiert. */
  const reportSet = async (output: OutputDocument): Promise<ReportPageSet | null | undefined> => {
    let set: ReportPageSet | null;
    cancelled.current = false;
    busy.current = true;
    try {
      const computed = props.computeReportPages(output);
      if (computed instanceof Promise) {
        // Der Dialog sperrt Änderungen, solange der Stand zu den Berichtsseiten passen muss.
        setDialog(null);
        setProgress({ done: 0, total: 0, cancelling: false, preparing: true });
        const { state: before } = source;
        set = await computed;
        setProgress(null);
        // Menü und Doppelklick können inzwischen ein anderes Projekt geöffnet haben (Review M12 N15).
        if (latestSource.current.state !== before) cancelled.current = true;
      } else set = computed;
    } catch {
      setProgress(null);
      set = null;
    }
    busy.current = false;
    if (wasCancelled()) {
      info(t('exchange.export.cancelled'));
      return undefined;
    }
    if (set !== null || output.state.reportDefinitions.size === 0) return set;
    props.onMessage({ text: t('exchange.export.reportsFailed'), kind: 'error' });
    return undefined;
  };

  /** Dateinamen mit Sprachkürzel. */
  const inLanguage = (job: ExportJob, code: string | null): ExportJob => ({
    ...job,
    suggestedName: nameWithLanguage(job.suggestedName, code),
    sheets: job.sheets.map((s) => ({ ...s, fileName: nameWithLanguage(s.fileName, code) })),
  });

  const projectPdf = async (state: DocumentState, choice: string | null): Promise<void> => {
    if (busy.current) return;
    const { output, input } = prepare(state, choice);
    const set = await reportSet(output);
    if (set === undefined) return;
    const job = buildProjectPdfJob(input, set);
    if (job === null) {
      setDialog(null);
      props.onMessage({ text: t('exchange.export.noPages'), kind: 'error' });
    } else void run(inLanguage(job, output.code), output.code);
  };

  const openPages = async (state: DocumentState, choice: string | null): Promise<void> => {
    if (busy.current) return;
    const { output, input } = prepare(state, choice);
    const set = await reportSet(output);
    if (set !== undefined) {
      setDialog({ type: 'exportPages', input, set, state, code: output.code });
    }
  };

  const run = async (job: ExportJob, code: string | null = null): Promise<void> => {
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
      const written = t('exchange.export.done', { total: outcome.fileCount });
      // M15: DXF trägt keine Bilder.
      const notes = [
        written,
        ...(outcome.omittedImages === undefined
          ? []
          : [t('images.omittedInDxf', { count: outcome.omittedImages })]),
        ...(outcome.brokenImages === undefined
          ? []
          : [t('images.brokenInOutput', { count: outcome.brokenImages })]),
      ];
      const done = notes.join(' · ');
      info(
        code === null
          ? done
          : t('translations.output.done', {
              message: done,
              language: languageLabel(code, i18n.language),
            }),
      );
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
      case 'exportProjectPdf':
        // Mit Zielsprachen erst die Sprache wählen.
        if (hasTargetLanguages(state) && props.getProjectInfo() !== null) {
          setDialog({ type: 'projectPdf', state });
        } else void projectPdf(state, null);
        break;
      case 'exportPages':
        void openPages(state, null);
        break;
      case 'importDxf':
        setDialog({ type: 'importDxf', pageId: props.getCurrentPageId() });
        break;
      case 'importLabels':
        setDialog({ type: 'importLabels' });
        break;
      case 'exportLabels':
        void once(async () => {
          // Beschriftungen gehen in die Quelltexte zurück: immer der bearbeitete Stand.
          const name = props.getProjectInfo()?.name.trim() ?? '';
          const file = t('exchange.labels.fileName');
          const result = await api.exchange.exportLabels({
            model: buildLabelExchange(state, uiLanguage),
            language: uiLanguage,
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
    case 'projectPdf': {
      const projectInfo = props.getProjectInfo();
      if (projectInfo === null) return null;
      return (
        <OutputLanguageDialog
          title={t('translations.output.projectPdf')}
          state={dialog.state}
          projectInfo={projectInfo}
          onSubmit={(code) => {
            void projectPdf(dialog.state, code);
          }}
          onClose={close}
        />
      );
    }
    case 'exportPages': {
      const projectInfo = props.getProjectInfo();
      return (
        <ExportPagesDialog
          input={dialog.input}
          set={dialog.set}
          currentPageId={props.getCurrentPageId()}
          languageSelect={
            dialog.code === null || projectInfo === null ? null : (
              <OutputLanguageSelect
                state={dialog.state}
                projectInfo={projectInfo}
                value={dialog.code}
                onChange={(code) => {
                  void openPages(dialog.state, code);
                }}
              />
            )
          }
          onExport={(job) => void run(inLanguage(job, dialog.code), dialog.code)}
          onClose={close}
        />
      );
    }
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
