import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useDialogFocus } from '../ui/dialogFocus';
import { useTranslation } from 'react-i18next';
import {
  FunctionKinds,
  ContactKinds,
  SymbolLimits,
  ok,
  resolveContactKind,
  type ConnectionDirection,
  type EcadError,
  type EcadResult,
  type FunctionKind,
  type SymbolDefinition,
  type SymbolElementRef,
  type SymbolTextSource,
} from '@ecad/core';
import {
  ConnectionDirections,
  ProjectSymbolLibraryId,
  type DocumentState,
  type EcadRendererApiM15,
  type EcadRendererApiM2,
  type EntityId,
  type ProjectSymbol,
  type SymbolDraftEditor,
} from '@ecad/core/contracts';
import {
  createSymbolDraftEditor,
  deleteElements,
  exportLibraryChecked,
  newSymbolDefinition,
  setMetadata,
  setPathContactKind,
  transformElements,
  updateGraphic,
  type TransformOp,
} from '@ecad/symbols';
import type { CatalogStore } from '../symbols/CatalogStore';
import { SymbolPreviewSvg } from '../symbols/SymbolPreviewSvg';
import { DraftCanvas, type ToolOptions } from './DraftCanvas';
import { SaveToLibraryDialog } from './SaveToLibraryDialog';
import {
  DraftTools,
  PerPath,
  SlotSources,
  allRefs,
  canChoosePerPath,
  chooseContactKind,
  copyOfLibrarySymbol,
  issueOf,
  pathContacts,
  reasonKey,
  selectionPivot,
  splitField,
  withFilled,
  type DraftTool,
} from './draftOps';

export interface SymbolEditorDialogProps {
  readonly api: EcadRendererApiM2;
  readonly state: DocumentState;
  readonly store: CatalogStore;
  readonly language: 'de' | 'en';
  /** Speichert ins Projekt; liefert den Fehler oder `null`. */
  readonly onSave: (symbol: ProjectSymbol) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
}

interface Session {
  readonly editor: SymbolDraftEditor;
  /** Bearbeitetes Projektsymbol; `null` = noch nicht im Projekt gespeichert. */
  readonly projectSymbolId: EntityId | null;
  readonly connectionGrid: number;
  readonly baseline: string;
}

type Notice = { readonly kind: 'error' | 'info'; readonly text: string } | null;

const DefaultFunction: FunctionKind = 'resistor';
const DefaultOptions: ToolOptions = {
  text: 'T',
  textHeight: 250,
  direction: 'up',
  connectionName: '',
  slotSource: 'device.designation',
};

/** Vergleichsform ohne Revision (die Revision erhöht erst das Speichern). */
const stringify = (def: SymbolDefinition): string => JSON.stringify({ ...def, revision: 0 });

/** Eingabefeld, das erst bei Verlassen oder Eingabetaste übernimmt (ein Undo-Schritt je Änderung). */
function CommitInputInner(props: {
  readonly value: string;
  readonly testId: string;
  readonly maxLength?: number;
  readonly onCommit: (value: string) => void;
}) {
  const [text, setText] = useState(props.value);
  return (
    <input
      data-testid={props.testId}
      value={text}
      maxLength={props.maxLength}
      onChange={(event) => {
        setText(event.target.value);
      }}
      onBlur={() => {
        if (text !== props.value) props.onCommit(text);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          if (text !== props.value) props.onCommit(text);
        }
      }}
    />
  );
}

function CommitInput(props: {
  readonly value: string;
  readonly testId: string;
  readonly maxLength?: number;
  readonly onCommit: (value: string) => void;
}) {
  // Neuer Wert von außen (Undo, anderes Element) → Eingabefeld neu aufbauen.
  return <CommitInputInner key={props.value} {...props} />;
}

function Row(props: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <label className="se-row">
      <span>{props.label}</span>
      {props.children}
    </label>
  );
}

/** Symbol-Editor als modales Vollbildfenster (ADR 0017). */
export function SymbolEditorDialog(props: SymbolEditorDialogProps) {
  const { t } = useTranslation();
  const tr = useCallback<Translate>(
    (key, params) => (params === undefined ? t(key) : t(key, params)),
    [t],
  );
  const { state, store, language, api } = props;
  const [session, setSession] = useState<Session | null>(null);
  const [, setVersion] = useState(0);
  const [tool, setTool] = useState<DraftTool>('select');
  const [options, setOptions] = useState<ToolOptions>(DefaultOptions);
  const [selection, setSelection] = useState<readonly SymbolElementRef[]>([]);
  const [notice, setNotice] = useState<Notice>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [confirmClose, setConfirmClose] = useState(false);
  const [newFunction, setNewFunction] = useState<FunctionKind>(DefaultFunction);
  const [librarySearch, setLibrarySearch] = useState('');
  const [libraryPick, setLibraryPick] = useState<{ libraryId: string; key: string } | null>(null);
  const [libraryId, setLibraryId] = useState(() => store.catalog.libraries()[0]?.libraryId ?? '');
  // Eigene Bibliotheken erscheinen, sobald sie geladen sind.
  useSyncExternalStore(store.subscribe, store.getVersion);
  const userLibraries = (api as Partial<EcadRendererApiM15>).userLibraries;
  const [saveToLibrary, setSaveToLibrary] = useState(false);
  /** Zuletzt in eine Bibliothek gespeicherter Stand; dafür fragt Schließen nicht nach. */
  const [savedToLibrary, setSavedToLibrary] = useState('');

  const editor = session?.editor ?? null;
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogRef);

  useEffect(() => {
    if (editor === null) return;
    return editor.onChanged(() => {
      setVersion((n) => n + 1);
    });
  }, [editor]);

  const draft = editor?.getDraft() ?? null;

  const showError = useCallback(
    (error: EcadError) => {
      setNotice({ kind: 'error', text: props.describe(error) });
    },
    [props],
  );

  // Auswahl auf vorhandene Elemente begrenzen (nach Undo/Löschen).
  const validSelection = useMemo(() => {
    if (draft === null) return [];
    const total = {
      graphic: draft.graphics.length,
      connection: draft.connections.length,
      textSlot: draft.textSlots.length,
    };
    return selection.filter((ref) => ref.index < total[ref.type]);
  }, [draft, selection]);

  // --- Sitzungen ----------------------------------------------------------------------------
  const startSession = useCallback(
    (def: SymbolDefinition, connectionGrid: number, projectSymbolId: EntityId | null): void => {
      setSession({
        editor: createSymbolDraftEditor(def, connectionGrid),
        projectSymbolId,
        connectionGrid,
        baseline: projectSymbolId === null ? '' : stringify(def),
      });
      setSavedToLibrary('');
      setSelection([]);
      setTool('select');
      setNotice(null);
      setFitSignal((n) => n + 1);
    },
    [],
  );

  const projectKeys = useMemo(
    () =>
      new Set(
        [...state.projectSymbols.values()]
          .filter((s) => s.libraryId === ProjectSymbolLibraryId)
          .map((s) => s.definition.key),
      ),
    [state],
  );

  const startNew = (): void => {
    let key = 'custom.symbol';
    for (let i = 2; projectKeys.has(key); i++) key = `custom.symbol${String(i)}`;
    startSession(newSymbolDefinition(newFunction, key), 400, null);
  };

  const startCopy = (): void => {
    if (libraryPick === null) return;
    const def = store.catalog.getSymbol(libraryPick.libraryId, libraryPick.key);
    const info = store.catalog.libraries().find((l) => l.libraryId === libraryPick.libraryId);
    if (def === undefined || info === undefined) return;
    startSession(
      copyOfLibrarySymbol(def, projectKeys, { de: '(Kopie)', en: '(copy)' }),
      info.connectionGrid,
      null,
    );
  };

  // --- Änderungen ---------------------------------------------------------------------------
  const run = useCallback(
    (
      labelKey: string,
      change: (draft: SymbolDefinition) => EcadResult<SymbolDefinition>,
    ): boolean => {
      if (editor === null) return false;
      const holder: { error: EcadError | null } = { error: null };
      const result = editor.apply(labelKey, (current) => {
        const next = change(current);
        if (next.ok) return next.value;
        holder.error = next.error;
        return current;
      });
      const failure = holder.error ?? (result.ok ? null : result.error);
      if (failure !== null) {
        setNotice({ kind: 'error', text: describeIssueError(tr, failure) });
        return false;
      }
      setNotice(null);
      return true;
    },
    [editor, tr],
  );

  const runMeta = (patch: Parameters<typeof setMetadata>[1]): void => {
    run('symbolEditor.undo.metadata', (d) => setMetadata(d, patch));
  };

  const transform = (op: TransformOp): void => {
    if (draft === null || session === null) return;
    const refs = validSelection.length > 0 ? validSelection : allRefs(draft);
    const pivot = selectionPivot(draft, refs, session.connectionGrid);
    run('symbolEditor.undo.transform', (d) =>
      transformElements(d, refs, pivot, op, session.connectionGrid),
    );
  };

  const deleteSelection = useCallback((): void => {
    if (validSelection.length === 0) return;
    if (run('symbolEditor.undo.delete', (d) => deleteElements(d, validSelection))) {
      setSelection([]);
    }
  }, [run, validSelection]);

  const undo = useCallback((): void => {
    if (editor?.undo() === true) setSelection([]);
  }, [editor]);
  const redo = useCallback((): void => {
    if (editor?.redo() === true) setSelection([]);
  }, [editor]);

  // --- Schließen ----------------------------------------------------------------------------
  const dirty =
    session !== null &&
    draft !== null &&
    stringify(draft) !== session.baseline &&
    stringify(draft) !== savedToLibrary;
  const requestClose = useCallback((): void => {
    if (dirty) setConfirmClose(true);
    else props.onClose();
  }, [dirty, props]);

  // --- Tastatur -----------------------------------------------------------------------------
  const keyState = useRef({
    tool,
    validSelection,
    requestClose,
    deleteSelection,
    undo,
    redo,
    draft,
    saveToLibrary,
  });
  useEffect(() => {
    keyState.current = {
      tool,
      validSelection,
      requestClose,
      deleteSelection,
      undo,
      redo,
      draft,
      saveToLibrary,
    };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const s = keyState.current;
      // Das Fenster darüber behält Escape und Tasten.
      if (s.saveToLibrary) return;
      const target = event.target;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;
      if (event.key === 'Escape') {
        event.stopPropagation();
        if (typing) {
          (target as HTMLElement).blur();
          return;
        }
        if (s.tool !== 'select') setTool('select');
        else if (s.validSelection.length > 0) setSelection([]);
        else s.requestClose();
        return;
      }
      if (typing) return;
      const ctrl = event.ctrlKey || event.metaKey;
      if (ctrl && event.key.toLowerCase() === 'z' && !event.shiftKey) {
        event.preventDefault();
        s.undo();
      } else if (ctrl && (event.key.toLowerCase() === 'y' || event.key.toLowerCase() === 'z')) {
        event.preventDefault();
        s.redo();
      } else if (ctrl && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        if (s.draft !== null) setSelection(allRefs(s.draft));
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        s.deleteSelection();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, []);

  // --- Speichern / Export -------------------------------------------------------------------
  const validation = useMemo(() => {
    if (editor === null || draft === null) return null;
    return editor.validate();
  }, [editor, draft]);

  const existing =
    session?.projectSymbolId === null || session === null
      ? undefined
      : state.projectSymbols.get(session.projectSymbolId);
  const usage = existing === undefined ? 0 : state.getSymbolUsage(existing.id).length;

  const save = (): void => {
    if (session === null || draft === null || validation === null) return;
    if (!validation.ok) {
      showError(validation.error);
      return;
    }
    const clash = [...state.projectSymbols.values()].some(
      (s) =>
        s.libraryId === ProjectSymbolLibraryId &&
        s.definition.key === draft.key &&
        s.id !== session.projectSymbolId,
    );
    if (clash) {
      setNotice({ kind: 'error', text: t('symbolEditor.keyTaken', { key: draft.key }) });
      return;
    }
    const changed = existing === undefined || stringify(existing.definition) !== stringify(draft);
    const symbol: ProjectSymbol =
      existing === undefined
        ? {
            id: crypto.randomUUID(),
            libraryId: ProjectSymbolLibraryId,
            libraryVersion: '',
            connectionGrid: session.connectionGrid,
            definition: draft,
          }
        : {
            ...existing,
            definition: {
              ...draft,
              revision: existing.definition.revision + (changed ? 1 : 0),
            },
          };
    const failure = props.onSave(symbol);
    if (failure !== null) {
      showError(failure);
      return;
    }
    setSession({ ...session, projectSymbolId: symbol.id, baseline: stringify(draft) });
    setNotice({ kind: 'info', text: t('symbolEditor.saved') });
  };
  const exportDraft = async (): Promise<void> => {
    if (draft === null || session === null || validation === null) return;
    if (!validation.ok) {
      showError(validation.error);
      return;
    }
    const file = exportLibraryChecked([draft], {
      libraryId: 'user.symbols',
      version: '1.0.0',
      name: { de: 'Eigene Symbole', en: 'Custom symbols' },
      license: 'CC0-1.0',
      connectionGrid: session.connectionGrid,
      defaultCategoryId: 'custom',
      categories: [
        {
          id: 'custom',
          parentId: null,
          name: { de: 'Eigene Symbole', en: 'Custom symbols' },
          sortOrder: 10,
        },
      ],
    });
    if (!file.ok) {
      showError(file.error);
      return;
    }
    const result = await api.symbolLibrary.exportLibrary({ file: file.value });
    if (!result.ok) {
      if (result.error.code !== 'CANCELLED') showError(result.error);
      return;
    }
    setNotice({ kind: 'info', text: t('symbolEditor.exported') });
  };

  // --- Darstellung --------------------------------------------------------------------------
  const categories = useMemo(() => {
    const first = store.catalog.libraries()[0];
    return first === undefined ? [] : store.catalog.categories(first.libraryId);
  }, [store]);

  const title = t('symbolEditor.title');

  if (session === null || draft === null || editor === null) {
    const libraries = store.catalog.libraries();
    const entries =
      librarySearch.trim() !== ''
        ? store.catalog.search(librarySearch.trim(), { language, limit: 60 }).flatMap((hit) => {
            const def = store.catalog.getSymbol(hit.libraryId, hit.key);
            return def === undefined ? [] : [{ libraryId: hit.libraryId, def }];
          })
        : store.catalog
            .symbols(libraryId, null, { recursive: true, language })
            .map((def) => ({ libraryId, def }));
    const projectSymbols = [...state.projectSymbols.values()].filter(
      (s) => s.libraryId === ProjectSymbolLibraryId,
    );
    return (
      <div className="symbol-editor-backdrop">
        <div
          className="symbol-editor start"
          ref={dialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          data-testid="symbol-editor"
          data-stage="start"
        >
          <h2>{title}</h2>
          <div className="se-start-grid">
            <section>
              <h3>{t('symbolEditor.startNew')}</h3>
              <Row label={t('symbolEditor.field.function')}>
                <select
                  data-testid="editor-new-function"
                  value={newFunction}
                  onChange={(event) => {
                    setNewFunction(event.target.value as FunctionKind);
                  }}
                >
                  {FunctionKinds.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(`functions.${kind}`)}
                    </option>
                  ))}
                </select>
              </Row>
              <button type="button" className="primary" data-testid="editor-new" onClick={startNew}>
                {t('symbolEditor.newSymbol')}
              </button>
            </section>
            <section>
              <h3>{t('symbolEditor.startProject')}</h3>
              <ul className="se-list" data-testid="editor-project-list">
                {projectSymbols.length === 0 ? (
                  <li className="hint">{t('symbolEditor.noProjectSymbols')}</li>
                ) : null}
                {projectSymbols.map((symbol) => (
                  <li key={symbol.id}>
                    <button
                      type="button"
                      className="se-list-item"
                      data-testid="editor-open-project"
                      data-symbol-key={symbol.definition.key}
                      onClick={() => {
                        startSession(symbol.definition, symbol.connectionGrid, symbol.id);
                      }}
                    >
                      <SymbolPreviewSvg definition={symbol.definition} size={36} />
                      <span>{symbol.definition.name[language]}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            <section className="se-wide">
              <h3>{t('symbolEditor.startCopy')}</h3>
              <div className="se-copy-controls">
                <select
                  data-testid="editor-library-select"
                  aria-label={t('symbolLibrary.libraries')}
                  value={libraryId}
                  onChange={(event) => {
                    setLibraryId(event.target.value);
                    setLibraryPick(null);
                  }}
                >
                  {libraries.map((l) => (
                    <option key={l.libraryId} value={l.libraryId}>
                      {l.name[language]}
                    </option>
                  ))}
                </select>
                <input
                  type="search"
                  data-testid="editor-library-search"
                  placeholder={t('symbolLibrary.searchPlaceholder')}
                  value={librarySearch}
                  onChange={(event) => {
                    setLibrarySearch(event.target.value);
                  }}
                />
                <button
                  type="button"
                  className="primary"
                  data-testid="editor-copy"
                  disabled={libraryPick === null}
                  onClick={startCopy}
                >
                  {t('symbolEditor.editCopy')}
                </button>
              </div>
              <ul className="se-list se-library" data-testid="editor-library-list">
                {entries.length === 0 ? (
                  <li className="hint">{t('symbolLibrary.noResults')}</li>
                ) : null}
                {entries.map((entry) => (
                  <li key={`${entry.libraryId}/${entry.def.key}`}>
                    <button
                      type="button"
                      className={`se-list-item${
                        libraryPick?.libraryId === entry.libraryId &&
                        libraryPick.key === entry.def.key
                          ? ' selected'
                          : ''
                      }`}
                      data-testid="editor-library-symbol"
                      data-symbol-key={entry.def.key}
                      onClick={() => {
                        setLibraryPick({ libraryId: entry.libraryId, key: entry.def.key });
                      }}
                      onDoubleClick={() => {
                        setLibraryPick({ libraryId: entry.libraryId, key: entry.def.key });
                        const info = store.catalog
                          .libraries()
                          .find((l) => l.libraryId === entry.libraryId);
                        if (info !== undefined) {
                          startSession(
                            copyOfLibrarySymbol(entry.def, projectKeys, {
                              de: '(Kopie)',
                              en: '(copy)',
                            }),
                            info.connectionGrid,
                            null,
                          );
                        }
                      }}
                    >
                      <SymbolPreviewSvg definition={entry.def} size={36} />
                      <span>{entry.def.name[language]}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <div className="modal-buttons">
            <button type="button" data-testid="editor-close" onClick={props.onClose}>
              {t('dialogs.close')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const single = validSelection.length === 1 ? validSelection[0] : undefined;
  const selectedConnection =
    single?.type === 'connection' ? draft.connections[single.index] : undefined;
  const selectedGraphic = single?.type === 'graphic' ? draft.graphics[single.index] : undefined;
  const selectedSlot = single?.type === 'textSlot' ? draft.textSlots[single.index] : undefined;
  const contactDefault = resolveContactKind({ functionKind: draft.functionKind });
  const hints: string[] = [];
  if (draft.connections.length === 0) hints.push(t('symbolEditor.hint.noConnections'));
  const hasDevice = draft.textSlots.some((s) => s.source === 'device.designation');
  if (!hasDevice) hints.push(t('symbolEditor.hint.noDesignation'));

  const toolLabel = (id: DraftTool): string => t(`symbolEditor.tool.${id}`);

  return (
    <div className="symbol-editor-backdrop">
      <div
        className="symbol-editor"
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="symbol-editor"
        data-stage="edit"
        data-dirty={dirty}
      >
        <header className="se-header">
          <h2>
            {title}: {draft.name[language]}
          </h2>
          <div className="se-actions">
            <button
              type="button"
              data-testid="editor-undo"
              disabled={!editor.canUndo()}
              onClick={undo}
            >
              {t('menu.edit.undo')}
            </button>
            <button
              type="button"
              data-testid="editor-redo"
              disabled={!editor.canRedo()}
              onClick={redo}
            >
              {t('menu.edit.redo')}
            </button>
          </div>
        </header>
        <div className="se-body">
          <div className="se-tools" role="toolbar" aria-label={t('symbolEditor.tools')}>
            {DraftTools.map((id) => (
              <button
                key={id}
                type="button"
                data-testid={`editor-tool-${id}`}
                className={tool === id ? 'active' : ''}
                aria-pressed={tool === id}
                onClick={() => {
                  setTool(id);
                }}
              >
                {toolLabel(id)}
              </button>
            ))}
            <hr />
            <button
              type="button"
              data-testid="editor-rotate"
              onClick={() => {
                transform('rotate90');
              }}
            >
              {t('symbolEditor.rotate')}
            </button>
            <button
              type="button"
              data-testid="editor-mirror-h"
              onClick={() => {
                transform('mirrorH');
              }}
            >
              {t('symbolEditor.mirrorH')}
            </button>
            <button
              type="button"
              data-testid="editor-mirror-v"
              onClick={() => {
                transform('mirrorV');
              }}
            >
              {t('symbolEditor.mirrorV')}
            </button>
            <button
              type="button"
              data-testid="editor-delete"
              disabled={validSelection.length === 0}
              onClick={deleteSelection}
            >
              {t('menu.edit.delete')}
            </button>
            <button
              type="button"
              data-testid="editor-fit"
              onClick={() => {
                setFitSignal((n) => n + 1);
              }}
            >
              {t('symbolEditor.fit')}
            </button>
          </div>
          <DraftCanvas
            draft={draft}
            connectionGrid={session.connectionGrid}
            tool={tool}
            options={options}
            selection={validSelection}
            run={run}
            onSelection={setSelection}
            onDirection={(direction) => {
              setOptions((o) => ({ ...o, direction }));
            }}
            onTool={setTool}
            fitSignal={fitSignal}
          />
          <div className="se-side">
            <section>
              <h3>{t('symbolEditor.metadata')}</h3>
              <Row label={t('symbolEditor.field.key')}>
                <CommitInput
                  testId="meta-key"
                  value={draft.key}
                  maxLength={SymbolLimits.keyMaxLength}
                  onCommit={(key) => {
                    runMeta({ key });
                  }}
                />
              </Row>
              <Row label={t('symbolEditor.field.nameDe')}>
                <CommitInput
                  testId="meta-name-de"
                  value={draft.name.de}
                  maxLength={SymbolLimits.nameMaxLength}
                  onCommit={(de) => {
                    runMeta({ name: { ...draft.name, de } });
                  }}
                />
              </Row>
              <Row label={t('symbolEditor.field.nameEn')}>
                <CommitInput
                  testId="meta-name-en"
                  value={draft.name.en}
                  maxLength={SymbolLimits.nameMaxLength}
                  onCommit={(en) => {
                    runMeta({ name: { ...draft.name, en } });
                  }}
                />
              </Row>
              <Row label={t('symbolEditor.field.descriptionDe')}>
                <CommitInput
                  testId="meta-description-de"
                  value={draft.description.de}
                  maxLength={SymbolLimits.descriptionMaxLength}
                  onCommit={(de) => {
                    runMeta({ description: { ...draft.description, de } });
                  }}
                />
              </Row>
              <Row label={t('symbolEditor.field.descriptionEn')}>
                <CommitInput
                  testId="meta-description-en"
                  value={draft.description.en}
                  maxLength={SymbolLimits.descriptionMaxLength}
                  onCommit={(en) => {
                    runMeta({ description: { ...draft.description, en } });
                  }}
                />
              </Row>
              <Row label={t('symbolEditor.field.category')}>
                <select
                  data-testid="meta-category"
                  value={draft.categoryId}
                  onChange={(event) => {
                    runMeta({ categoryId: event.target.value });
                  }}
                >
                  <option value="">{t('symbolEditor.noCategory')}</option>
                  {draft.categoryId !== '' && !categories.some((c) => c.id === draft.categoryId) ? (
                    <option value={draft.categoryId}>{draft.categoryId}</option>
                  ) : null}
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name[language]}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label={t('symbolEditor.field.function')}>
                <select
                  data-testid="meta-function"
                  value={draft.functionKind}
                  onChange={(event) => {
                    runMeta({ functionKind: event.target.value as FunctionKind });
                  }}
                >
                  {FunctionKinds.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(`functions.${kind}`)}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label={t('symbolEditor.field.contactKind')}>
                <select
                  data-testid="meta-contactKind"
                  value={draft.pathContactKinds === undefined ? (draft.contactKind ?? '') : PerPath}
                  onChange={(event) => {
                    const value = event.target.value;
                    run('symbolEditor.undo.metadata', (d) => ok(chooseContactKind(d, value)));
                  }}
                >
                  <option value="">
                    {t('symbolEditor.contactKindDefault', {
                      kind:
                        contactDefault === null
                          ? t('symbolEditor.contactKind.none')
                          : t(`symbolEditor.contactKind.${contactDefault}`),
                    })}
                  </option>
                  {ContactKinds.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(`symbolEditor.contactKind.${kind}`)}
                    </option>
                  ))}
                  {canChoosePerPath(draft) ? (
                    <option value={PerPath}>{t('symbolEditor.contactKindPerPath')}</option>
                  ) : null}
                </select>
              </Row>
              {pathContacts(draft).map((path, i) => (
                <Row key={i} label={t('symbolEditor.pathContactKind', path)}>
                  <select
                    data-testid="meta-path-contactKind"
                    value={path.kind}
                    onChange={(event) => {
                      const kind = event.target.value === 'NC' ? 'NC' : 'NO';
                      run('symbolEditor.undo.metadata', (d) => ok(setPathContactKind(d, i, kind)));
                    }}
                  >
                    {(['NO', 'NC'] as const).map((kind) => (
                      <option key={kind} value={kind}>
                        {t(`symbolEditor.contactKind.${kind}`)}
                      </option>
                    ))}
                  </select>
                </Row>
              ))}
              {draft.pathContactKinds === undefined ? null : (
                <p className="hint">{t('symbolEditor.hint.perPath')}</p>
              )}
              <Row label={t('symbolEditor.field.keywords')}>
                <CommitInput
                  testId="meta-keywords"
                  value={draft.keywords.join(', ')}
                  onCommit={(text) => {
                    runMeta({
                      keywords: text
                        .split(',')
                        .map((k) => k.trim())
                        .filter((k) => k !== ''),
                    });
                  }}
                />
              </Row>
            </section>

            <section data-testid="editor-tool-options">
              <h3>{t('symbolEditor.toolOptions')}</h3>
              {tool === 'text' ? (
                <>
                  <Row label={t('symbolEditor.option.text')}>
                    <input
                      data-testid="option-text"
                      value={options.text}
                      maxLength={SymbolLimits.textMaxLength}
                      onChange={(event) => {
                        setOptions({ ...options, text: event.target.value });
                      }}
                    />
                  </Row>
                  <Row label={t('symbolEditor.option.textHeight')}>
                    <input
                      data-testid="option-text-height"
                      type="number"
                      min={SymbolLimits.minTextHeight / 100}
                      max={SymbolLimits.maxTextHeight / 100}
                      step={0.5}
                      value={options.textHeight / 100}
                      onChange={(event) => {
                        const mm = Number(event.target.value);
                        if (Number.isFinite(mm)) {
                          setOptions({ ...options, textHeight: Math.round(mm * 100) });
                        }
                      }}
                    />
                  </Row>
                </>
              ) : null}
              {tool === 'connection' ? (
                <>
                  <Row label={t('symbolEditor.option.connectionName')}>
                    <input
                      data-testid="option-connection-name"
                      value={options.connectionName}
                      maxLength={SymbolLimits.connectionNameMaxLength}
                      onChange={(event) => {
                        setOptions({ ...options, connectionName: event.target.value });
                      }}
                    />
                  </Row>
                  <Row label={t('symbolEditor.option.direction')}>
                    <select
                      data-testid="option-direction"
                      value={options.direction}
                      onChange={(event) => {
                        setOptions({
                          ...options,
                          direction: event.target.value as ConnectionDirection,
                        });
                      }}
                    >
                      {ConnectionDirections.map((d) => (
                        <option key={d} value={d}>
                          {t(`symbolEditor.direction.${d}`)}
                        </option>
                      ))}
                    </select>
                  </Row>
                  <p className="hint">{t('symbolEditor.hint.spaceDirection')}</p>
                </>
              ) : null}
              {tool === 'textSlot' ? (
                <Row label={t('symbolEditor.option.slotSource')}>
                  <select
                    data-testid="option-slot-source"
                    value={options.slotSource}
                    onChange={(event) => {
                      setOptions({
                        ...options,
                        slotSource: event.target.value as SymbolTextSource,
                      });
                    }}
                  >
                    {SlotSources.map((source) => (
                      <option key={source} value={source}>
                        {t(`symbolEditor.slotSource.${source}`)}
                      </option>
                    ))}
                  </select>
                </Row>
              ) : null}
              {tool === 'polyline' ? (
                <p className="hint">{t('symbolEditor.hint.polyline')}</p>
              ) : null}
              {tool === 'arc' ? <p className="hint">{t('symbolEditor.hint.arc')}</p> : null}
              {tool === 'select' ? <p className="hint">{t('symbolEditor.hint.select')}</p> : null}
            </section>

            {single === undefined ? null : (
              <section data-testid="editor-selection-props">
                <h3>{t('symbolEditor.selection')}</h3>
                {selectedConnection === undefined ? null : (
                  <>
                    <Row label={t('symbolEditor.option.connectionName')}>
                      <CommitInput
                        testId="sel-connection-name"
                        value={selectedConnection.defaultName}
                        maxLength={SymbolLimits.connectionNameMaxLength}
                        onCommit={(name) => {
                          run('symbolEditor.undo.edit', (d) =>
                            ok({
                              ...d,
                              connections: d.connections.map((c, i) =>
                                i === single.index ? { ...c, defaultName: name } : c,
                              ),
                            }),
                          );
                        }}
                      />
                    </Row>
                    <Row label={t('symbolEditor.option.direction')}>
                      <select
                        data-testid="sel-connection-direction"
                        value={selectedConnection.direction}
                        onChange={(event) => {
                          const direction = event.target.value as ConnectionDirection;
                          run('symbolEditor.undo.edit', (d) =>
                            ok({
                              ...d,
                              connections: d.connections.map((c, i) =>
                                i === single.index ? { ...c, direction } : c,
                              ),
                            }),
                          );
                        }}
                      >
                        {ConnectionDirections.map((d) => (
                          <option key={d} value={d}>
                            {t(`symbolEditor.direction.${d}`)}
                          </option>
                        ))}
                      </select>
                    </Row>
                    <p className="hint" data-testid="sel-connection-position">
                      {t('symbolEditor.position', {
                        x: (selectedConnection.position.x / 100).toFixed(2),
                        y: (selectedConnection.position.y / 100).toFixed(2),
                      })}
                    </p>
                  </>
                )}
                {selectedGraphic === undefined ? null : (
                  <>
                    <p>
                      {t(
                        `symbolEditor.tool.${selectedGraphic.kind === 'rectangle' ? 'rectangle' : selectedGraphic.kind}`,
                      )}
                    </p>
                    {selectedGraphic.kind === 'rectangle' ||
                    selectedGraphic.kind === 'circle' ||
                    (selectedGraphic.kind === 'polyline' && selectedGraphic.closed) ? (
                      <label className="se-check">
                        <input
                          type="checkbox"
                          data-testid="sel-filled"
                          checked={selectedGraphic.filled}
                          onChange={(event) => {
                            const filled = event.target.checked;
                            run('symbolEditor.undo.edit', (d) =>
                              updateGraphic(d, single.index, (g) => withFilled(g, filled)),
                            );
                          }}
                        />
                        {t('symbolEditor.filled')}
                      </label>
                    ) : null}
                    {selectedGraphic.kind === 'text' ? (
                      <Row label={t('symbolEditor.option.text')}>
                        <CommitInput
                          testId="sel-text"
                          value={selectedGraphic.content}
                          maxLength={SymbolLimits.textMaxLength}
                          onCommit={(content) => {
                            run('symbolEditor.undo.edit', (d) =>
                              updateGraphic(d, single.index, (g) =>
                                g.kind === 'text' ? { ...g, content } : g,
                              ),
                            );
                          }}
                        />
                      </Row>
                    ) : null}
                  </>
                )}
                {selectedSlot === undefined ? null : (
                  <>
                    <p data-testid="sel-slot-key">{selectedSlot.key}</p>
                    <Row label={t('symbolEditor.option.slotSource')}>
                      <select
                        data-testid="sel-slot-source"
                        value={selectedSlot.source}
                        onChange={(event) => {
                          const source = event.target.value as SymbolTextSource;
                          run('symbolEditor.undo.edit', (d) =>
                            ok({
                              ...d,
                              textSlots: d.textSlots.map((s, i) =>
                                i === single.index ? { ...s, source } : s,
                              ),
                            }),
                          );
                        }}
                      >
                        {[
                          ...SlotSources,
                          ...(SlotSources.includes(selectedSlot.source)
                            ? []
                            : [selectedSlot.source]),
                        ].map((source) => (
                          <option key={source} value={source}>
                            {SlotSources.includes(source)
                              ? t(`symbolEditor.slotSource.${source}`)
                              : source}
                          </option>
                        ))}
                      </select>
                    </Row>
                  </>
                )}
              </section>
            )}

            <section data-testid="editor-issues">
              <h3>{t('symbolEditor.checks')}</h3>
              {validation?.ok === true ? (
                <p className="se-ok" data-testid="editor-valid">
                  {t('symbolEditor.valid')}
                </p>
              ) : (
                <p className="se-issue" role="status" data-testid="editor-issue">
                  {validation?.ok === false ? describeIssueError(tr, validation.error) : ''}
                </p>
              )}
              {hints.map((hint) => (
                <p key={hint} className="hint" data-testid="editor-hint">
                  {hint}
                </p>
              ))}
            </section>
          </div>
        </div>
        <footer className="se-footer">
          <span className="se-usage" data-testid="editor-usage">
            {existing === undefined
              ? t('symbolEditor.notInProject')
              : usage > 0
                ? t('symbolEditor.usage', { count: usage })
                : t('symbolEditor.unused')}
          </span>
          {notice === null ? null : (
            <span
              className={notice.kind === 'error' ? 'se-notice error' : 'se-notice'}
              role="alert"
              data-testid="editor-notice"
            >
              {notice.text}
            </span>
          )}
          <span className="se-spacer" />
          {confirmClose ? (
            <span className="se-confirm" data-testid="editor-confirm-close">
              {t('symbolEditor.discardQuestion')}
              <button type="button" data-testid="editor-discard" onClick={props.onClose}>
                {t('symbolEditor.discard')}
              </button>
              <button
                type="button"
                data-testid="editor-keep"
                onClick={() => {
                  setConfirmClose(false);
                }}
              >
                {t('symbolEditor.keepEditing')}
              </button>
            </span>
          ) : (
            <>
              {userLibraries === undefined ? null : (
                <button
                  type="button"
                  data-testid="editor-save-library"
                  disabled={validation?.ok !== true}
                  onClick={() => {
                    setNotice(null);
                    setSaveToLibrary(true);
                  }}
                >
                  {t('userLibraries.saveTo')} …
                </button>
              )}
              <button type="button" data-testid="editor-export" onClick={() => void exportDraft()}>
                {t('symbolEditor.export')}
              </button>
              <button
                type="button"
                className="primary"
                data-testid="editor-save"
                disabled={validation?.ok !== true}
                onClick={save}
              >
                {existing === undefined ? t('symbolEditor.saveNew') : t('symbolEditor.save')}
              </button>
              <button type="button" data-testid="editor-close" onClick={requestClose}>
                {t('dialogs.close')}
              </button>
            </>
          )}
        </footer>
      </div>
      {saveToLibrary && userLibraries !== undefined ? (
        <SaveToLibraryDialog
          api={userLibraries}
          symbol={draft}
          connectionGrid={session.connectionGrid}
          language={language}
          describe={props.describe}
          onClose={() => {
            setSaveToLibrary(false);
          }}
          onSaved={(text) => {
            setSaveToLibrary(false);
            setSavedToLibrary(stringify(draft));
            setNotice({ kind: 'info', text });
          }}
        />
      ) : null}
    </div>
  );
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** Verständliche Meldung zu einem Prüf- oder Editorfehler (`params.reason`/`params.field`). */
export function describeIssueError(t: Translate, error: EcadError): string {
  const { reason, field } = issueOf(error);
  if (reason === '' && field === '') return t(error.messageKey);
  const parts = splitField(field);
  const known = [
    'key',
    'name',
    'description',
    'categoryId',
    'functionKind',
    'contactKind',
    'keywords',
    'graphics',
    'connections',
    'textSlots',
    'representation',
    'revision',
  ];
  const root = known.includes(parts.root) ? parts.root : 'other';
  let what = t(`symbolEditor.fieldName.${root}`);
  if (parts.number !== null) what += ` ${String(parts.number)}`;
  if (parts.root === 'name' || parts.root === 'description') {
    if (parts.rest.startsWith('de')) what += ' (de)';
    else if (parts.rest.startsWith('en')) what += ' (en)';
  }
  return t(`symbolEditor.issue.${reasonKey(reason)}`, { what });
}
