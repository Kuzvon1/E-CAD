import { useEffect, useState, useSyncExternalStore } from 'react';
import type {
  Command,
  ConnectivityModel,
  DocumentState,
  EcadDocumentApi,
  EcadError,
  EcadExchangeApi,
  EcadQualityApi,
  EcadReportApi,
  EcadSettingsApi,
  EntityId,
  ProjectInfo,
} from '@ecad/core/contracts';
import type { DocumentAdapter } from '../document/DocumentAdapter';
import type { BlockedEdit } from '../document/editGuard';
import { qualityUi } from './qualityUi';
import { applyRevisionTemplate, jumpTarget } from './revisionLogic';
import { RevisionPrompt } from './RevisionPrompt';
import { RevisionWindow } from './RevisionWindow';
import { RuleSettingsWindow } from './RuleSettingsWindow';

export interface QualityHostProps {
  readonly api: {
    readonly quality: EcadQualityApi;
    readonly settings: EcadSettingsApi;
    readonly document: Pick<EcadDocumentApi, 'onMenuCommand'>;
    readonly reports: Pick<EcadReportApi, 'exportPdf' | 'exportCsv'>;
    readonly exchange: Pick<EcadExchangeApi, 'exportXlsx'>;
  };
  readonly source: Pick<
    DocumentAdapter,
    'state' | 'revision' | 'whenIdle' | 'onBlocked' | 'beginTransaction'
  >;
  readonly projectInfo: ProjectInfo | null;
  readonly state: DocumentState | null;
  readonly connectivity: ConnectivityModel | null;
  readonly projectName: string;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  /** Sprung aus dem Vergleich: Seite öffnen, gegebenenfalls ein Objekt wählen. */
  readonly onJump: (pageId: EntityId, objectId: EntityId | null) => void;
  /** Eine an der Freigabesperre gescheiterte Änderung wurde nachgeholt. */
  readonly onUnlocked: () => void;
  /** Ein Fenster wurde geschlossen; das Meldungsfenster prüft dann neu. */
  readonly onClosed: () => void;
}

/**
 * Einhängepunkt der Qualitätsfenster (M10): abonniert die Menübefehle selbst und stellt die Rückfrage zur
 * Freigabesperre. Als Letztes in `App.tsx` einhängen, damit die Rückfrage über allen Fenstern liegt.
 */
export function QualityHost(props: QualityHostProps) {
  const { api, source, state } = props;
  const request = useSyncExternalStore(qualityUi.subscribe, qualityUi.getSnapshot);
  const [blocked, setBlocked] = useState<BlockedEdit | null>(null);
  const open = state !== null;

  useEffect(
    () =>
      api.document.onMenuCommand(({ command }) => {
        if (!open || (command !== 'ruleSettings' && command !== 'manageRevisions')) return;
        if (document.querySelector('[role="dialog"]') !== null) return;
        if (command === 'ruleSettings') qualityUi.openRuleSettings();
        else qualityUi.openRevisions();
      }),
    [api, open],
  );

  useEffect(() => source.onBlocked(setBlocked), [source]);

  // Kein Projekt mehr: Fenster zu, sonst ginge es beim nächsten Projekt ungefragt auf.
  useEffect(() => {
    if (!open) qualityUi.close();
  }, [open]);

  if (state === null) return null;
  const applyTemplate = (name: string): EcadError | null => {
    const current = source.state ?? state;
    const begun = source.beginTransaction('commands.addTitleBlockTemplate');
    if (!begun.ok) return begun.error;
    const failure = applyRevisionTemplate(begun.value, current, name);
    if (failure !== null) {
      begun.value.rollback();
      return failure;
    }
    const committed = begun.value.commit();
    return committed.ok ? null : committed.error;
  };
  const close = (): void => {
    qualityUi.close();
    props.onClosed();
  };
  return (
    <>
      {request?.kind === 'ruleSettings' ? (
        <RuleSettingsWindow
          state={state}
          connectivity={props.connectivity}
          api={api.quality}
          projectName={props.projectName}
          execute={props.execute}
          describe={props.describe}
          onClose={close}
        />
      ) : null}
      {request?.kind === 'revisions' ? (
        <RevisionWindow
          state={state}
          connectivity={props.connectivity}
          source={source}
          api={api}
          execute={props.execute}
          describe={props.describe}
          exporter={api}
          projectInfo={props.projectInfo}
          onTitleBlock={applyTemplate}
          onJump={(change) => {
            const target = jumpTarget(state, change);
            if (target === null) return;
            close();
            props.onJump(target.pageId, target.objectId);
          }}
          onClose={close}
        />
      ) : null}
      {blocked === null ? null : (
        <RevisionPrompt
          blocked={blocked}
          state={state}
          api={api}
          execute={props.execute}
          describe={props.describe}
          onDone={() => {
            setBlocked(null);
            props.onUnlocked();
          }}
          onClose={() => {
            setBlocked(null);
          }}
        />
      )}
    </>
  );
}
