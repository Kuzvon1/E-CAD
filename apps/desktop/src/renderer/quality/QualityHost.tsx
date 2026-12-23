import { useEffect, useSyncExternalStore } from 'react';
import type {
  Command,
  ConnectivityModel,
  DocumentState,
  EcadDocumentApi,
  EcadError,
  EcadQualityApi,
} from '@ecad/core/contracts';
import { qualityUi } from './qualityUi';
import { RuleSettingsWindow } from './RuleSettingsWindow';

export interface QualityHostProps {
  readonly api: {
    readonly quality: EcadQualityApi;
    readonly document: Pick<EcadDocumentApi, 'onMenuCommand'>;
  };
  readonly state: DocumentState | null;
  readonly connectivity: ConnectivityModel | null;
  readonly projectName: string;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  /** Ein Fenster wurde geschlossen; das Meldungsfenster prüft dann neu. */
  readonly onClosed: () => void;
}

/** Einhängepunkt der Qualitätsfenster (M10): abonniert die Menübefehle selbst. */
export function QualityHost(props: QualityHostProps) {
  const { api, state } = props;
  const request = useSyncExternalStore(qualityUi.subscribe, qualityUi.getSnapshot);
  const open = state !== null;

  useEffect(
    () =>
      api.document.onMenuCommand(({ command }) => {
        if (command !== 'ruleSettings' || !open) return;
        if (document.querySelector('[role="dialog"]') !== null) return;
        qualityUi.openRuleSettings();
      }),
    [api, open],
  );

  // Kein Projekt mehr: Fenster zu, sonst ginge es beim nächsten Projekt ungefragt auf.
  useEffect(() => {
    if (!open) qualityUi.close();
  }, [open]);

  if (request === null || state === null) return null;
  return (
    <RuleSettingsWindow
      state={state}
      connectivity={props.connectivity}
      api={api.quality}
      projectName={props.projectName}
      execute={props.execute}
      describe={props.describe}
      onClose={() => {
        qualityUi.close();
        props.onClosed();
      }}
    />
  );
}
