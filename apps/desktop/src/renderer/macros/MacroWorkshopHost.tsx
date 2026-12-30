/**
 * Makro-Werkstatt (ADR 0098): nimmt `openMacroWorkshop` an, holt Makro und Zwischenstand und zeigt die Werkstatt.
 * Ein Zwischenstand wird angeboten, nie von selbst geladen.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { openMacroWorkshop } from '@ecad/core';
import type {
  EcadError,
  EcadRendererApiM15,
  Macro,
  MacroDraft,
  MacroWorkshop,
} from '@ecad/core/contracts';
import { describeError } from '../errors';
import { pushMenuTarget } from '../navigation/menuTargets';
import { onOutputRequest, type OutputHostProps } from '../output/outputHost';
import { Modal } from '../ui/Modal';
import { MacroWorkshopWindow } from './MacroWorkshopWindow';
import { macroChecksum, sameMacro } from './workshopModel';

export type WorkshopApi = Pick<EcadRendererApiM15, 'extensions' | 'userLibraries'>;

/** Womit die Werkstatt öffnet. */
export interface WorkshopSession {
  /** Fassung der Datei beim Öffnen; `null`, wenn es die Datei nicht mehr gibt. */
  readonly stored: Macro | null;
  readonly baseChecksum: string;
  readonly workshop: MacroWorkshop;
  readonly fromDraft: boolean;
}

type View =
  | { readonly type: 'closed' }
  | { readonly type: 'loading' }
  | { readonly type: 'error'; readonly message: string }
  | { readonly type: 'draft'; readonly stored: Macro | null; readonly draft: MacroDraft }
  | { readonly type: 'open'; readonly session: WorkshopSession; readonly key: number };

export function MacroWorkshopHost(props: OutputHostProps) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<View>({ type: 'closed' });
  const busy = useRef(false);
  const counter = useRef(0);
  // App reicht das ganze `window.ecad` durch; die Teile für Makros kennt `OutputHostProps` nicht.
  const api = props.api as unknown as Partial<WorkshopApi>;

  const describe = (error: EcadError): string =>
    describeError(
      (key, params) => (params === undefined ? i18n.t(key) : i18n.t(key, params)),
      (key) => i18n.exists(key),
      error,
    );

  const close = (): void => {
    busy.current = false;
    setView({ type: 'closed' });
  };

  const start = (
    stored: Macro | null,
    macro: Macro,
    baseChecksum: string,
    draft: boolean,
  ): void => {
    const opened = openMacroWorkshop(macro);
    if (!opened.ok) {
      setView({ type: 'error', message: describe(opened.error) });
      return;
    }
    counter.current += 1;
    setView({
      type: 'open',
      key: counter.current,
      session: { stored, baseChecksum, workshop: opened.value, fromDraft: draft },
    });
  };

  const load = async (macroId: string): Promise<void> => {
    const { extensions, userLibraries } = api;
    if (extensions === undefined || userLibraries === undefined || busy.current) return;
    busy.current = true;
    setView({ type: 'loading' });
    const [file, draft] = await Promise.all([
      extensions.getMacro({ id: macroId }),
      userLibraries.getMacroDraft({ macroId }),
    ]);
    const kept = draft.ok ? draft.value : null;
    const gone = !file.ok && file.error.params?.['reason'] === 'macroUnknown';
    if (!file.ok && !(gone && kept !== null)) {
      setView({ type: 'error', message: describe(file.error) });
      return;
    }
    const stored = file.ok ? file.value : null;
    if (kept !== null && (stored === null || !sameMacro(kept.macro, stored))) {
      setView({ type: 'draft', stored, draft: kept });
      return;
    }
    if (stored === null) return;
    // Ein Stand, der der Datei gleicht (Absturz nach dem Speichern), hat nichts mehr zu bieten.
    if (kept !== null) await userLibraries.discardMacroDraft({ macroId });
    start(stored, stored, macroChecksum(stored), false);
  };

  useEffect(() =>
    onOutputRequest((request) => {
      if (request.type === 'openMacroWorkshop') void load(request.macroId);
    }),
  );

  // Schon beim Laden und in den Rückfragen davor gilt: Menübefehle und Strg+S treffen nicht das Projekt. Die
  // Werkstatt legt ihr eigenes Ziel darüber.
  const active = view.type !== 'closed';
  useEffect(() => {
    if (!active) return;
    return pushMenuTarget({ handle: () => undefined });
  }, [active]);

  if (view.type === 'closed' || view.type === 'loading') return null;
  if (view.type === 'error') {
    return (
      <Modal
        title={t('macros.workshop.title')}
        testId="macro-workshop-error"
        onClose={close}
        error={view.message}
      >
        <p>{t('macros.workshop.openFailed')}</p>
      </Modal>
    );
  }
  if (view.type === 'draft') {
    const { stored, draft } = view;
    const changed = stored === null || macroChecksum(stored) !== draft.baseChecksum;
    return (
      <Modal
        title={t('macros.workshopTitle', { name: draft.macro.name })}
        testId="macro-draft"
        cancelLabel={t('macros.workshop.later')}
        submitLabel={t('macros.workshop.resume')}
        onClose={close}
        onSubmit={() => {
          start(stored, draft.macro, draft.baseChecksum, true);
        }}
      >
        <p>{t('macros.draftFound')}</p>
        <p>
          {t('macros.workshop.draftTime', {
            time: new Date(draft.savedAt).toLocaleString(i18n.language),
          })}
        </p>
        {changed ? <p className="macro-bad">{t('macros.changedMeanwhile')}</p> : null}
        <div className="row">
          <button
            type="button"
            data-testid="macro-draft-discard"
            onClick={() => {
              void api.userLibraries?.discardMacroDraft({ macroId: draft.macro.id }).then(() => {
                if (stored === null) close();
                else start(stored, stored, macroChecksum(stored), false);
              });
            }}
          >
            {t('macros.discardDraft')}
          </button>
        </div>
      </Modal>
    );
  }
  return (
    <MacroWorkshopWindow
      key={view.key}
      session={view.session}
      api={api as WorkshopApi}
      describe={describe}
      onClose={close}
    />
  );
}
