import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  Command,
  ConnectivityModel,
  DocumentState,
  EcadDocumentApi,
  EcadError,
  EcadQualityApi,
  LanguageCode,
  ProjectInfo,
} from '@ecad/core/contracts';
import { LanguageViewer } from './LanguageViewer';
import type { TranslationJump } from './navigation';
import { outputDocument, outputReportPages } from './outputDocument';
import { TranslationManager } from './TranslationManager';
import { translationsUi } from './translationsUi';

export interface TranslationsHostProps {
  readonly api: {
    readonly quality: Pick<EcadQualityApi, 'exportTranslations' | 'importTranslations'>;
    readonly document: Pick<EcadDocumentApi, 'onMenuCommand'>;
  };
  readonly state: DocumentState | null;
  readonly projectInfo: ProjectInfo | null;
  readonly projectName: string;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onJump: (jump: TranslationJump) => void;
  /** Für die Berichtsseiten der Ansicht in Fremdsprache. */
  readonly connectivity?: ConnectivityModel | null | undefined;
  readonly onLog?: ((message: string, context?: Record<string, unknown>) => void) | undefined;
}

/** Einhängepunkt des Übersetzungsmanagers (M10): abonniert den Menübefehl selbst. */
export function TranslationsHost(props: TranslationsHostProps) {
  const { api, state } = props;
  const request = useSyncExternalStore(translationsUi.subscribe, translationsUi.getSnapshot);
  const open = state !== null;
  const { i18n } = useTranslation();
  const uiLanguage = i18n.language === 'en' ? 'en' : 'de';
  const [viewing, setViewing] = useState<LanguageCode | null>(null);
  const { projectInfo, connectivity, onLog } = props;
  const build = useCallback(
    (language: LanguageCode) => {
      if (state === null) throw new Error('no project');
      const output = outputDocument(state, projectInfo, language, uiLanguage);
      const set = connectivity ? outputReportPages(output, connectivity) : null;
      return { output, set };
    },
    [state, projectInfo, connectivity, uiLanguage],
  );

  useEffect(
    () =>
      api.document.onMenuCommand(({ command }) => {
        if (command !== 'manageTranslations' || !open) return;
        if (document.querySelector('[role="dialog"]') !== null) return;
        translationsUi.openManager();
      }),
    [api, open],
  );

  // Kein Projekt mehr: Fenster zu, sonst ginge es beim nächsten Projekt ungefragt auf.
  useEffect(() => {
    if (!open) translationsUi.close();
  }, [open]);
  if (!open && viewing !== null) setViewing(null);

  if (state === null) return null;
  if (viewing !== null) {
    return (
      <LanguageViewer
        state={state}
        projectInfo={projectInfo}
        initialLanguage={viewing}
        build={build}
        onLog={(message, context) => onLog?.(message, context)}
        onClose={() => {
          setViewing(null);
          translationsUi.openManager();
        }}
      />
    );
  }
  if (request === null) return null;
  return (
    <TranslationManager
      state={state}
      projectInfo={props.projectInfo ?? undefined}
      projectName={props.projectName}
      api={api.quality}
      execute={props.execute}
      describe={props.describe}
      onJump={props.onJump}
      onView={setViewing}
      onClose={translationsUi.close}
    />
  );
}
