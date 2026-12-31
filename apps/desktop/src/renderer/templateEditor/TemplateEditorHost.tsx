/** Fenster des Schriftfeld-Editors (ADR 0096): `editTemplate`. */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { templateImageRefs } from '@ecad/core';
import type { EcadApi, EcadError, EntityId } from '@ecad/core/contracts';
import { activeDocumentAdapter } from '../document/DocumentAdapter';
import { describeError } from '../errors';
import { onOutputRequest, type OutputHostProps } from '../output/outputHost';
import { Modal } from '../ui/Modal';
import { useProjectState } from '../useProjectState';
import { getDraftImages } from './draftImages';
import { loadDraft, removeDraft, type StoredDraft } from './draftStore';
import { TemplateEditorDialog, type TemplateSession } from './TemplateEditorDialog';
import './templateEditor.css';

type Prompt =
  /** Nicht gespeicherter Entwurf; `requested`: Vorlage, die gerade geöffnet werden sollte. */
  | { readonly type: 'restore'; readonly stored: StoredDraft; readonly requested: EntityId | null }
  | { readonly type: 'switched'; readonly name: string; readonly projectId: string };

export function TemplateEditorHost({ api, controller }: OutputHostProps) {
  const { t, i18n } = useTranslation();
  // Die Hosts bekommen das ganze `window.ecad`, typisiert sind nur die M15-Teile.
  const project = useProjectState(api as unknown as EcadApi);
  const info = project.status === 'open' ? project.info : null;
  const projectId = info?.projectId ?? null;
  const [session, setSession] = useState<TemplateSession | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [seenProject, setSeenProject] = useState<string | null>(null);
  const [sessionKey, setSessionKey] = useState(0);

  if (seenProject !== projectId) {
    setSeenProject(projectId);
    if (session !== null && session.projectId !== projectId) {
      const stored = loadDraft(session.projectId);
      setPrompt(
        stored === null
          ? null
          : { type: 'switched', name: stored.name, projectId: session.projectId },
      );
      setSession(null);
    } else if (projectId !== null) {
      const stored = loadDraft(projectId);
      setPrompt(stored === null ? null : { type: 'restore', stored, requested: null });
    } else {
      setPrompt((current) => (current?.type === 'restore' ? null : current));
    }
  }

  /** Neues Fenster für eine Vorlage des offenen Projekts. */
  const openFresh = (templateId: EntityId, id: string): void => {
    const template = activeDocumentAdapter()?.state?.titleBlockTemplates.get(templateId);
    if (template === undefined) return;
    const copy = template.builtinKey !== null;
    const name = copy ? t('dialogs.templates.copySuffix', { name: template.name }) : template.name;
    setSessionKey(sessionKey + 1);
    setSession({
      key: sessionKey + 1,
      projectId: id,
      templateId,
      copy,
      name,
      baseName: name,
      base: template.definition,
      draft: template.definition,
    });
  };

  const latest = useRef({ projectId, open: session !== null, openFresh });
  useEffect(() => {
    latest.current = { projectId, open: session !== null, openFresh };
  });
  useEffect(
    () =>
      onOutputRequest((request) => {
        if (request.type !== 'editTemplate') return;
        const current = latest.current;
        if (current.projectId === null || current.open) return;
        const stored = loadDraft(current.projectId);
        if (stored !== null) {
          setPrompt({ type: 'restore', stored, requested: request.templateId });
        } else current.openFresh(request.templateId, current.projectId);
      }),
    [],
  );

  /** Vorher die im Entwurf neu eingesetzten Bilder wieder ins Projekt legen. */
  const restore = async (stored: StoredDraft): Promise<void> => {
    if (projectId === null) return;
    setPrompt(null);
    const images = await getDraftImages(
      projectId,
      templateImageRefs(stored.draft).map((ref) => ref.hash),
    );
    // Einzeln, damit ein abgelehntes Bild die übrigen nicht mitnimmt.
    let failure: EcadError | null = null;
    for (const image of images) {
      const adopted = await api.images?.adoptImages({ images: [image] });
      if (adopted !== undefined && !adopted.ok) failure ??= adopted.error;
    }
    if (latest.current.projectId !== projectId) return;
    const notice =
      failure === null
        ? {}
        : {
            notice: describeError(
              (key, params) => t(key, params ?? {}),
              (key) => i18n.exists(key),
              failure,
            ),
          };
    setSessionKey(sessionKey + 1);
    setSession({ ...stored, ...notice, key: sessionKey + 1, projectId });
  };

  const adapter = activeDocumentAdapter();
  return (
    <>
      {session === null || adapter === null || info === null ? null : (
        <TemplateEditorDialog
          key={session.key}
          session={session}
          adapter={adapter}
          api={api}
          projectInfo={info}
          samplePageId={controller?.pageId ?? null}
          onClose={() => {
            setSession(null);
          }}
        />
      )}
      {prompt?.type === 'restore' ? (
        <Modal
          title={t('templateEditor.restoreTitle')}
          testId="te-restore"
          onClose={() => {
            setPrompt(null);
          }}
          onSubmit={() => {
            void restore(prompt.stored);
          }}
          submitLabel={t('templateEditor.restore')}
          cancelLabel={t('templateEditor.later')}
        >
          <p>{t('templateEditor.restoreText', { name: prompt.stored.name })}</p>
          <button
            type="button"
            className="te-inline"
            data-testid="te-restore-discard"
            onClick={() => {
              if (projectId === null) return;
              removeDraft(projectId);
              setPrompt(null);
              if (prompt.requested !== null) openFresh(prompt.requested, projectId);
            }}
          >
            {t('templateEditor.discardDraft')}
          </button>
        </Modal>
      ) : null}
      {prompt?.type === 'switched' ? (
        <Modal
          title={t('templateEditor.restoreTitle')}
          testId="te-switched"
          onClose={() => {
            setPrompt(null);
          }}
          cancelLabel={t('templateEditor.understood')}
        >
          <p>{t('templateEditor.switched', { name: prompt.name })}</p>
          <button
            type="button"
            className="te-inline"
            data-testid="te-switched-discard"
            onClick={() => {
              removeDraft(prompt.projectId);
              setPrompt(null);
            }}
          >
            {t('templateEditor.discardDraft')}
          </button>
        </Modal>
      ) : null}
    </>
  );
}
