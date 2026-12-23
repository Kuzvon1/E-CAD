import { useEffect, useSyncExternalStore } from 'react';
import type {
  Command,
  DocumentState,
  EcadDocumentApi,
  EcadError,
  EcadQualityApi,
  ProjectInfo,
} from '@ecad/core/contracts';
import type { TranslationJump } from './navigation';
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
}

/** Einhängepunkt des Übersetzungsmanagers (M10): abonniert den Menübefehl selbst. */
export function TranslationsHost(props: TranslationsHostProps) {
  const { api, state } = props;
  const request = useSyncExternalStore(translationsUi.subscribe, translationsUi.getSnapshot);
  const open = state !== null;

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

  if (request === null || state === null) return null;
  return (
    <TranslationManager
      state={state}
      projectInfo={props.projectInfo ?? undefined}
      projectName={props.projectName}
      api={api.quality}
      execute={props.execute}
      describe={props.describe}
      onJump={props.onJump}
      onClose={translationsUi.close}
    />
  );
}
