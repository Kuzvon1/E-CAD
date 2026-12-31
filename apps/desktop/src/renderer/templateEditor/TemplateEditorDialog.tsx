/**
 * Fenster des Schriftfeld-Editors (ADR 0096): Entwurf mit eigenem Undo; das Projekt ändert sich genau einmal, beim
 * Speichern. Der Entwurf liegt zusätzlich im `localStorage` (`draftStore`), bis er gespeichert oder verworfen ist.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  addTitleBlockTemplate,
  canonicalEquals,
  checkTemplateFit,
  copyTitleBlockTemplate,
  createTemplateDraftEditor,
  getTemplateUsage,
  listTemplateSources,
  templateDraftOperations as ops,
  templateImageRefs,
  updateTitleBlockTemplate,
} from '@ecad/core';
import {
  TitleBlockLimits,
  type EcadError,
  type EntityId,
  type ProjectInfo,
  type TemplateElementRef,
  type TitleBlockDefinition,
  type TitleBlockFieldSource,
} from '@ecad/core/contracts';
import { embeddedImageHref } from '@ecad/render';
import type { DocumentAdapter } from '../document/DocumentAdapter';
import { describeError } from '../errors';
import type { OutputHostProps } from '../output/outputHost';
import { useDialogFocus } from '../ui/dialogFocus';
import { Modal } from '../ui/Modal';
import { useCurrentError } from '../ui/staleError';
import { putDraftImages } from './draftImages';
import { removeDraft, storeDraft } from './draftStore';
import { TemplateImageToolButton } from './ImageTool';
import {
  allRefs,
  customName,
  existingRefs,
  fieldOf,
  graphicOf,
  graphicText,
  longText,
  refId,
  sameRef,
  sourceLabel,
  TemplateTools,
  type DrawOptions,
  type TemplateTool,
  type Translate,
} from './model';
import { SourceSelect, TemplatePanel } from './TemplatePanel';
import { TemplateCanvas } from './TemplateCanvas';
import { TemplatePreview } from './TemplatePreview';
import './templateEditor.css';

export interface TemplateSession {
  /** Neu je Öffnen, damit das Fenster frisch aufgebaut wird. */
  readonly key: number;
  readonly projectId: string;
  readonly templateId: EntityId;
  /** Kopie von `templateId`, die erst beim Speichern entsteht. */
  readonly copy: boolean;
  readonly name: string;
  readonly baseName: string;
  readonly base: TitleBlockDefinition;
  readonly draft: TitleBlockDefinition;
  /** Meldung, mit der das Fenster öffnet (Fehler beim Wiederaufnehmen). */
  readonly notice?: string;
}

export interface TemplateEditorDialogProps {
  readonly session: TemplateSession;
  readonly adapter: DocumentAdapter;
  readonly api: OutputHostProps['api'];
  readonly projectInfo: Pick<ProjectInfo, 'name' | 'description'> | undefined;
  readonly samplePageId: EntityId | null;
  readonly onClose: () => void;
}

type Confirm = 'discard' | 'save' | 'changed' | null;
const GridSteps = [0, 50, 100, 250, 500] as const;

export function TemplateEditorDialog(props: TemplateEditorDialogProps) {
  const { session, adapter } = props;
  const { t, i18n } = useTranslation();
  const tr = useCallback<Translate>((key, params) => t(key, params ?? {}), [t]);
  const [editor] = useState(() => createTemplateDraftEditor(session.draft));
  const [draft, setDraft] = useState(session.draft);
  useEffect(() => editor.onChanged(setDraft), [editor]);
  const [state, setState] = useState(() => adapter.settledState);
  useEffect(
    () =>
      adapter.subscribe(() => {
        const next = adapter.settledState;
        if (next !== null) setState(next);
      }),
    [adapter],
  );
  const [name, setName] = useState(session.name);
  const [tool, setTool] = useState<TemplateTool>('select');
  const [fieldSource, setFieldSource] = useState<TitleBlockFieldSource>('page.title');
  const [grid, setGrid] = useState<number>(100);
  const [selection, setSelection] = useState<readonly TemplateElementRef[]>([]);
  const [tab, setTab] = useState<'edit' | 'preview'>('edit');
  const [long, setLong] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [rawNotice, setNotice] = useState<string | null>(session.notice ?? null);
  const notice = useCurrentError(rawNotice);
  const [fitSignal, setFitSignal] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const focus = useDialogFocus(dialogRef);

  const dirty = name !== session.baseName || !canonicalEquals(draft, session.base);
  useEffect(() => {
    if (!dirty) {
      removeDraft(session.projectId);
      return;
    }
    storeDraft(session.projectId, {
      templateId: session.templateId,
      copy: session.copy,
      name,
      baseName: session.baseName,
      base: session.base,
      draft,
    });
  }, [dirty, name, draft, session]);

  const describe = useCallback(
    (error: EcadError): string => describeError(tr, (key) => i18n.exists(key), error),
    [tr, i18n],
  );

  // --- Feldquellen und Anzeige --------------------------------------------------------------
  const sources = useMemo(
    () =>
      state === null
        ? []
        : listTemplateSources(state, props.samplePageId, {
            projectInfo: props.projectInfo,
            translate: (key) => t(key),
            textLanguage: i18n.language === 'en' ? 'en' : 'de',
          }),
    [state, props.samplePageId, props.projectInfo, t, i18n.language],
  );
  const examples = useMemo(
    () => new Map<string, string>(sources.map((s) => [s.source, s.example])),
    [sources],
  );
  const drawOptions = useMemo<DrawOptions>(
    () => ({
      // Ohne Wert im Projekt steht der Name der Quelle da, damit das Feld sichtbar bleibt.
      fieldText: (source) => {
        const example = examples.get(source) ?? '';
        if (example !== '') return example;
        // Kurz, damit der Platzhalter ins Feld passt.
        return `‹${customName(source, tr) ?? sourceLabel(source as TitleBlockFieldSource, tr)}›`;
      },
      translate: (key) => t(key),
    }),
    [examples, tr, t],
  );
  const previewText = useCallback(
    (source: string): string => {
      const example = examples.get(source) ?? '';
      if (!long) return example;
      return longText(
        source,
        example === '' ? sourceLabel(source as TitleBlockFieldSource, tr) : example,
        t('templateEditor.longSample'),
      );
    },
    [examples, long, tr, t],
  );

  // --- Bilder -------------------------------------------------------------------------------
  const hashes = templateImageRefs(draft)
    .map((ref) => ref.hash)
    .join(' ');
  const [images, setImages] = useState<ReadonlyMap<string, Uint8Array>>(new Map());
  const imageApi = props.api.images;
  useEffect(() => {
    if (hashes === '' || imageApi === undefined) return;
    let active = true;
    // Einzeln, damit ein fehlendes Bild nicht alle verdeckt.
    void Promise.all(hashes.split(' ').map((hash) => imageApi.getImages({ hashes: [hash] }))).then(
      (results) => {
        if (!active) return;
        const found = results.flatMap((r) => (r.ok ? r.value : []));
        setImages(new Map(found.map((a) => [a.ref.hash, a.bytes])));
      },
    );
    return () => {
      active = false;
    };
  }, [hashes, imageApi]);
  const imageHref = useMemo(() => embeddedImageHref((hash) => images.get(hash) ?? null), [images]);
  // Die Daten eines ungespeicherten Entwurfs mitsichern (auch nach Rückgängig und Wiederholen).
  useEffect(() => {
    if (!dirty) return;
    void putDraftImages(
      session.projectId,
      templateImageRefs(draft).flatMap((ref) => {
        const bytes = images.get(ref.hash);
        return bytes === undefined ? [] : [{ ref, bytes }];
      }),
    );
  }, [dirty, draft, images, session.projectId]);

  // --- Änderungen ---------------------------------------------------------------------------
  const apply = useCallback(
    (label: string, update: (d: TitleBlockDefinition) => TitleBlockDefinition): boolean => {
      const result = editor.apply(label, update);
      setNotice(result.ok ? null : t('templateEditor.invalid'));
      return result.ok;
    },
    [editor, t],
  );
  const valid = existingRefs(draft, selection);
  const remove = useCallback((): void => {
    const refs = existingRefs(editor.getDraft(), selection);
    if (refs.length === 0) return;
    if (apply('delete', (d) => ops.deleteElements(d, refs))) setSelection([]);
  }, [apply, editor, selection]);
  const undo = useCallback((): void => {
    if (editor.undo()) setSelection([]);
    setNotice(null);
  }, [editor]);
  const redo = useCallback((): void => {
    if (editor.redo()) setSelection([]);
    setNotice(null);
  }, [editor]);

  // --- Wirkung und Passprüfung --------------------------------------------------------------
  const usage = useMemo(
    () =>
      state === null || session.copy ? null : getTemplateUsage(state, session.templateId, draft),
    [state, session, draft],
  );
  const problems = useMemo(
    () => (state === null ? [] : checkTemplateFit(state, session.templateId, draft)),
    [state, session, draft],
  );
  const problemTexts = problems.map((p) =>
    t(`templateEditor.fit.${p.reason}`, {
      format: `${p.format} ${t(`inspector.option.pageOrientation.${p.orientation}`)}`,
    }),
  );
  const used =
    usage !== null && (usage.pageIds.length > 0 || usage.projectDefault || usage.reports);

  // --- Speichern und Schließen --------------------------------------------------------------
  const close = useCallback((): void => {
    removeDraft(session.projectId);
    props.onClose();
  }, [session, props]);
  const requestClose = useCallback((): void => {
    if (dirty) setConfirm('discard');
    else props.onClose();
  }, [dirty, props]);

  /** Kopie anlegen und ändern bzw. ändern: in jedem Fall ein Undo-Schritt. */
  const write = (next: TitleBlockDefinition, asNew: boolean): EcadError | null => {
    const trimmed = name.trim();
    if (asNew) {
      const added = adapter.execute(addTitleBlockTemplate(trimmed, next));
      return added.ok ? null : added.error;
    }
    if (!session.copy) {
      const updated = adapter.execute(
        updateTitleBlockTemplate(session.templateId, session.base, {
          name: trimmed,
          definition: next,
        }),
      );
      return updated.ok ? null : updated.error;
    }
    const tx = adapter.beginTransaction('commands.copyTitleBlockTemplate');
    if (!tx.ok) return tx.error;
    const copied = tx.value.execute(copyTitleBlockTemplate(session.templateId, trimmed));
    const id = copied.ok
      ? copied.value.changes.find((c) => c.kind === 'titleBlockTemplate')?.id
      : undefined;
    const source = id === undefined ? undefined : adapter.state?.titleBlockTemplates.get(id);
    if (!copied.ok || id === undefined || source === undefined) {
      tx.value.rollback();
      return copied.ok ? null : copied.error;
    }
    const updated = tx.value.execute(
      updateTitleBlockTemplate(id, source.definition, { name: trimmed, definition: next }),
    );
    if (!updated.ok) {
      tx.value.rollback();
      return updated.error;
    }
    const committed = tx.value.commit();
    return committed.ok ? null : committed.error;
  };

  const save = (asNew = false): void => {
    setConfirm(null);
    const seen = { blocked: false };
    const off = adapter.onBlocked(() => {
      seen.blocked = true;
    });
    const failure = write(editor.getDraft(), asNew);
    off();
    if (failure === null) {
      close();
      return;
    }
    if (seen.blocked) {
      // Die Rückfrage zur Revision liegt darüber; nach dem Entsperren läuft das Speichern weiter.
      adapter.afterUnblock(close);
      setNotice(`${t('templateEditor.notSaved')} ${describe(failure)}`);
      return;
    }
    const reason = failure.params?.['reason'];
    if (reason === 'templateChanged' || reason === 'unknownTemplate') setConfirm('changed');
    else setNotice(describe(failure));
  };

  const requestSave = (): void => {
    if (name.trim() === '') {
      setNotice(t('templateEditor.nameMissing'));
      return;
    }
    if (problemTexts.length > 0) {
      setNotice(problemTexts.join(' '));
      return;
    }
    if (!session.copy && !dirty) {
      close();
      return;
    }
    if (used) setConfirm('save');
    else save();
  };

  // --- Tastatur -----------------------------------------------------------------------------
  const keys = useRef({
    tool,
    grid,
    selection,
    requestSave,
    requestClose,
    remove,
    undo,
    redo,
    apply,
  });
  useEffect(() => {
    keys.current = {
      tool,
      grid,
      selection,
      requestSave,
      requestClose,
      remove,
      undo,
      redo,
      apply,
    };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      // Liegt ein Dialog darüber, gehören die Tasten ihm.
      if (!focus.isTop()) return;
      const s = keys.current;
      const target = event.target;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;
      const ctrl = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (ctrl && key === 's') {
        event.preventDefault();
        event.stopPropagation();
        // Ein Feld mit angefangener Eingabe übernimmt erst.
        if (typing) (target as HTMLElement).blur();
        s.requestSave();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (typing) (target as HTMLElement).blur();
        else if (s.tool !== 'select') setTool('select');
        else if (s.selection.length > 0) setSelection([]);
        else s.requestClose();
        return;
      }
      if (typing) return;
      const arrows: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const arrow = arrows[event.key];
      if (ctrl && key === 'z' && !event.shiftKey) {
        event.preventDefault();
        s.undo();
      } else if (ctrl && (key === 'y' || key === 'z')) {
        event.preventDefault();
        s.redo();
      } else if (ctrl && key === 'a') {
        event.preventDefault();
        setSelection(allRefs(editor.getDraft()));
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        s.remove();
      } else if (arrow !== undefined && !ctrl && s.selection.length > 0) {
        event.preventDefault();
        const step = (s.grid || 10) * (event.shiftKey ? 10 : 1);
        s.apply('move', (d) =>
          ops.moveElements(d, s.selection, { x: arrow[0] * step, y: arrow[1] * step }),
        );
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [editor, focus]);

  const elementName = (ref: TemplateElementRef): string => {
    const field = fieldOf(draft, ref);
    if (field !== undefined) {
      const source = customName(field.source, tr) ?? sourceLabel(field.source, tr);
      return `${t('templateEditor.tool.field')}: ${source}`;
    }
    const g = graphicOf(draft, ref);
    if (g === undefined) return '';
    if (g.kind === 'text') {
      return `${t('templateEditor.tool.text')}: ${graphicText(g, tr)}`;
    }
    return `${t(`templateEditor.tool.${g.kind}`)} ${String(ref.type === 'graphic' ? ref.index + 1 : '')}`;
  };

  const title = t('templateEditor.title');
  return (
    <>
      <div className="te-backdrop">
        <div
          className="te-window"
          ref={dialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          data-testid="template-editor"
          data-dirty={dirty}
        >
          <header className="te-header">
            <h2>{title}</h2>
            <label className="te-name">
              <span>{t('templateEditor.name')}</span>
              <input
                data-testid="te-name"
                value={name}
                maxLength={TitleBlockLimits.nameMaxLength}
                onChange={(event) => {
                  setName(event.target.value);
                }}
              />
            </label>
            <span className="te-spacer" />
            <button type="button" data-testid="te-undo" disabled={!editor.canUndo()} onClick={undo}>
              {t('templateEditor.undo')}
            </button>
            <button type="button" data-testid="te-redo" disabled={!editor.canRedo()} onClick={redo}>
              {t('templateEditor.redo')}
            </button>
            <button
              type="button"
              className="te-primary"
              data-testid="te-save"
              onClick={requestSave}
            >
              {t('templateEditor.save')}
            </button>
            <button type="button" data-testid="te-close" onClick={requestClose}>
              {t('dialogs.cancel')}
            </button>
          </header>
          <div className="te-body">
            <nav className="te-tools" aria-label={t('templateEditor.tools')}>
              {TemplateTools.map((id) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`te-tool-${id}`}
                  aria-pressed={tool === id}
                  className={tool === id ? 'active' : undefined}
                  onClick={() => {
                    setTool(id);
                    setTab('edit');
                    if (id !== 'select') setSelection([]);
                  }}
                >
                  {t(`templateEditor.tool.${id}`)}
                </button>
              ))}
              <TemplateImageToolButton
                label={t('templateEditor.tool.image')}
                api={imageApi}
                area={draft.titleBlock}
                onInsert={(graphic, asset) => {
                  void putDraftImages(session.projectId, [asset]);
                  const index = editor.getDraft().titleBlock.graphics.length;
                  setTool('select');
                  setTab('edit');
                  if (apply('image', (d) => ops.addGraphic(d, graphic))) {
                    setSelection([{ type: 'graphic', index }]);
                  }
                }}
                onError={(error) => {
                  setNotice(describe(error));
                }}
                onRotated={() => {
                  setNotice(t('images.rotationApplied'));
                }}
              />
              {tool === 'field' ? (
                <div className="te-field-source">
                  <span>{t('templateEditor.sourceLabel')}</span>
                  <SourceSelect
                    testId="te-tool-source"
                    value={fieldSource}
                    sources={sources}
                    onChange={setFieldSource}
                  />
                </div>
              ) : null}
              {tool === 'select' ? null : (
                <p className="te-hint">{t(`templateEditor.hint.${tool}`)}</p>
              )}
              <h3 id="te-elements-title">{t('templateEditor.elements')}</h3>
              <ul
                className="te-elements"
                data-testid="te-elements"
                aria-labelledby="te-elements-title"
              >
                {allRefs(draft).map((ref) => {
                  const chosen = valid.some((r) => sameRef(r, ref));
                  return (
                    <li key={refId(ref)}>
                      <button
                        type="button"
                        className={chosen ? 'selected' : undefined}
                        aria-pressed={chosen}
                        title={elementName(ref)}
                        onClick={(event) => {
                          setTool('select');
                          if (!event.shiftKey && !event.ctrlKey) setSelection([ref]);
                          else {
                            setSelection(
                              chosen ? valid.filter((r) => !sameRef(r, ref)) : [...valid, ref],
                            );
                          }
                        }}
                      >
                        {elementName(ref)}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
            <main className="te-main">
              <div className="te-viewbar">
                {(['edit', 'preview'] as const).map((id) => (
                  <button
                    key={id}
                    type="button"
                    data-testid={`te-tab-${id}`}
                    aria-pressed={tab === id}
                    className={tab === id ? 'active' : undefined}
                    onClick={() => {
                      setTab(id);
                    }}
                  >
                    {t(`templateEditor.view.${id}`)}
                  </button>
                ))}
                <span className="te-spacer" />
                {tab === 'edit' ? (
                  <>
                    <label>
                      {t('templateEditor.grid')}{' '}
                      <select
                        data-testid="te-grid"
                        value={grid}
                        onChange={(event) => {
                          setGrid(Number(event.target.value));
                        }}
                      >
                        {GridSteps.map((step) => (
                          <option key={step} value={step}>
                            {step === 0
                              ? t('dialogs.none')
                              : `${String(step / 100).replace('.', i18n.language === 'de' ? ',' : '.')} mm`}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      data-testid="te-fit"
                      onClick={() => {
                        setFitSignal((n) => n + 1);
                      }}
                    >
                      {t('templateEditor.zoomFit')}
                    </button>
                  </>
                ) : (
                  <label className="te-check">
                    <input
                      type="checkbox"
                      data-testid="te-long"
                      checked={long}
                      onChange={(event) => {
                        setLong(event.target.checked);
                      }}
                    />
                    {t('templateEditor.previewLong')}
                  </label>
                )}
              </div>
              {tab === 'edit' ? (
                <TemplateCanvas
                  draft={draft}
                  tool={tool}
                  selection={valid}
                  fieldSource={fieldSource}
                  grid={grid}
                  drawOptions={drawOptions}
                  imageHref={imageHref}
                  fitSignal={fitSignal}
                  onApply={apply}
                  onSelection={setSelection}
                  onPlaced={(ref) => {
                    setTool('select');
                    setSelection([ref]);
                  }}
                />
              ) : (
                <TemplatePreview draft={draft} fieldText={previewText} imageHref={imageHref} />
              )}
            </main>
            <TemplatePanel
              draft={draft}
              selection={valid}
              sources={sources}
              onApply={apply}
              onDelete={remove}
              onInvalid={() => {
                setNotice(t('templateEditor.invalidNumber'));
              }}
            />
          </div>
          <footer className="te-footer" data-testid="te-footer">
            <div className="te-usage" data-testid="te-usage">
              {session.copy ? (
                <span>{t('templateEditor.newTemplate')}</span>
              ) : usage === null || !used ? (
                <span>{t('templateEditor.usageNone')}</span>
              ) : (
                <UsageLines usage={usage} />
              )}
            </div>
            {problemTexts.length > 0 ? (
              <p className="te-error" role="alert" data-testid="te-fit-problem">
                {problemTexts.join(' ')}
              </p>
            ) : null}
            {notice !== null && !problemTexts.join(' ').includes(notice) ? (
              <p className="te-error" role="alert" data-testid="te-notice">
                {notice}
              </p>
            ) : null}
          </footer>
        </div>
      </div>
      {confirm === 'discard' ? (
        <Modal
          title={t('templateEditor.discard')}
          testId="te-discard"
          onClose={() => {
            setConfirm(null);
          }}
          onSubmit={close}
          submitLabel={t('templateEditor.discardAction')}
          cancelLabel={t('templateEditor.keepEditing')}
        >
          <p>{t('templateEditor.discardText')}</p>
        </Modal>
      ) : null}
      {confirm === 'save' && usage !== null ? (
        <Modal
          title={t('templateEditor.saveTitle')}
          testId="te-save-confirm"
          onClose={() => {
            setConfirm(null);
          }}
          onSubmit={() => {
            save();
          }}
          submitLabel={t('templateEditor.save')}
        >
          <UsageLines usage={usage} />
        </Modal>
      ) : null}
      {confirm === 'changed' ? (
        <Modal
          title={t('templateEditor.changedTitle')}
          testId="te-changed"
          onClose={() => {
            setConfirm(null);
          }}
          onSubmit={() => {
            save(true);
          }}
          submitLabel={t('templateEditor.saveAsNew')}
          cancelLabel={t('templateEditor.keepEditing')}
        >
          <p>{t('templateEditor.changedText')}</p>
        </Modal>
      ) : null}
    </>
  );
}

function UsageLines({ usage }: { readonly usage: ReturnType<typeof getTemplateUsage> }) {
  const { t } = useTranslation();
  return (
    <div className="te-usage-lines">
      <p>{t('templateEditor.usage', { count: usage.pageIds.length })}</p>
      {usage.projectDefault ? <p>{t('templateEditor.usageDefault')}</p> : null}
      {usage.reports ? <p>{t('templateEditor.usageReports')}</p> : null}
      <p>{t('templateEditor.usagePaths', { count: usage.changedPathPageIds.length })}</p>
      {usage.numberedWires > 0 ? (
        <>
          <p>{t('templateEditor.usageNumbers', { count: usage.numberedWires })}</p>
          <p>{t('templateEditor.numberHint')}</p>
        </>
      ) : null}
    </div>
  );
}
