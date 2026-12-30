/**
 * Fenster der Makro-Werkstatt (M15, ADR 0098): eigene Zeichenfläche über einem Dokument im Speicher. Nichts hier
 * erreicht das Projekt: eigener Adapter, eigenes Undo, eigene Zwischenablage, Menübefehle über `menuTargets`.
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  closeMacroWorkshop,
  createStateDesignationFormatter,
  fromEmbeddedImages,
  getPageDiscipline,
  openMacroWorkshop,
  type MacroWorkshopResult,
} from '@ecad/core';
import {
  LinePresets,
  type EcadError,
  type EcadResult,
  type EditorMenuCommand,
  type EditorMenuState,
  type EntityId,
  type ImageAsset,
  type Language,
  type Macro,
  type MacroWorkshop,
  type ProjectInfo,
  type PropertyEdit,
  type PropertyTarget,
  type SymbolSource,
} from '@ecad/core/contracts';
import { createImageCache } from '@ecad/render';
import { ClipboardStore } from '../clipboard/ClipboardStore';
import { AskDialog } from '../dialogs/DeviceDialogs';
import { TextPrompt } from '../dialogs/SmallDialogs';
import { ContinuationDialog, PotentialChoiceDialog } from '../dialogs/WiringDialogs';
import { DocumentAdapter } from '../document/DocumentAdapter';
import { memoryDocumentApi } from '../document/memoryDocumentApi';
import type { EditorCallbacks, EditorController } from '../editor/EditorController';
import { EditorSurface } from '../editor/EditorSurface';
import { ToolKinds, type ToolKind } from '../editor/tools';
import { applyPropertyEdit, type DesignationFlowUi } from '../flows/designationFlows';
import { pushMenuTarget } from '../navigation/menuTargets';
import { PropertyPanel } from '../panels/PropertyPanel';
import { SymbolLibraryPanel } from '../panels/SymbolLibraryPanel';
import { CatalogStore } from '../symbols/CatalogStore';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu';
import { useDialogFocus } from '../ui/dialogFocus';
import { Modal } from '../ui/Modal';
import { useLatest } from '../ui/useLatest';
import type { WorkshopApi, WorkshopSession } from './MacroWorkshopHost';
import {
  asNewMacro,
  createDraftWriter,
  macroChecksum,
  placeholderChanges,
  sameMacro,
  storedMacro,
} from './workshopModel';
import './macroWorkshop.css';

export interface MacroWorkshopWindowProps {
  readonly session: WorkshopSession;
  readonly api: WorkshopApi;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
}

type Prompt =
  | { readonly type: 'save'; readonly macro: Macro }
  | { readonly type: 'changed'; readonly macro: Macro; readonly missing: boolean }
  | { readonly type: 'discard' }
  | { readonly type: 'text'; readonly resolve: (text: string | null) => void }
  | { readonly type: 'potential' }
  | { readonly type: 'continuation' }
  | {
      readonly type: 'ask';
      readonly title: string;
      readonly message: string;
      readonly yesLabel: string;
      readonly resolve: (yes: boolean) => void;
    };

interface Message {
  readonly text: string;
  readonly kind: 'error' | 'info';
}

const noopSubscribe = () => () => undefined;
const WorkshopProjectId = 'macro-workshop';

export function MacroWorkshopWindow(props: MacroWorkshopWindowProps) {
  const { session, api, describe } = props;
  const { t, i18n } = useTranslation();
  const language: Language = i18n.language === 'en' ? 'en' : 'de';
  const rootRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const focus = useDialogFocus(rootRef);

  // --- Stand der Bearbeitung -------------------------------------------------------------------
  const [workshop, setWorkshop] = useState<MacroWorkshop>(session.workshop);
  /** Gespeicherte Fassung; ohne Datei (gelöscht) der Ausgangsstand. */
  const [base, setBase] = useState<Macro>(session.stored ?? session.workshop.retained.source);
  const [checksum, setChecksum] = useState(session.baseChecksum);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [menu, setMenu] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [libraryFocus, setLibraryFocus] = useState(0);

  /** Bilddaten aller Fassungen: Was gelöscht und wiederhergestellt wird, muss noch da sein. */
  const [images] = useState(() => {
    const assets = new Map<string, ImageAsset>();
    for (const macro of [session.stored, session.workshop.retained.source]) {
      for (const asset of fromEmbeddedImages(macro?.content.images ?? [])) {
        assets.set(asset.ref.hash, asset);
      }
    }
    return assets;
  });
  const [imageCache] = useState(() =>
    createImageCache({
      load: (hashes) => Promise.resolve(hashes.flatMap((h) => images.get(h) ?? [])),
    }),
  );
  useEffect(
    () => () => {
      imageCache.dispose();
    },
    [imageCache],
  );

  const [adapter] = useState(
    () =>
      new DocumentAdapter({
        api: memoryDocumentApi(session.workshop.snapshot),
        secondary: true,
        onError: (error) => {
          setMessage({ text: describe(error), kind: 'error' });
        },
      }),
  );
  useEffect(() => {
    adapter.start();
    return () => {
      adapter.dispose();
    };
  }, [adapter]);
  const state = useSyncExternalStore(adapter.subscribe, () => adapter.settledState);
  const [clipboard] = useState(() => new ClipboardStore());
  const [controller, setController] = useState<EditorController | null>(null);

  const compute = (
    from: MacroWorkshop,
    current: NonNullable<typeof state>,
  ): EcadResult<MacroWorkshopResult> =>
    closeMacroWorkshop(from, current, { images: [...images.values()] });
  const outcome = useMemo(
    () =>
      state === null ? null : closeMacroWorkshop(workshop, state, { images: [...images.values()] }),
    [workshop, state, images],
  );
  // Ein Stand ohne gültiges Makro (z. B. leere Seite) ist auch eine Änderung.
  const dirty = outcome !== null && (!outcome.ok || !sameMacro(outcome.value.macro, base));
  const changes = outcome?.ok === true ? placeholderChanges(base, outcome.value.macro) : null;
  const unused =
    outcome?.ok === true
      ? outcome.value.notices.flatMap((n) =>
          n.code === 'placeholderUnused'
            ? [outcome.value.macro.placeholders.find((p) => p.key === n.key)?.label ?? n.key]
            : [],
        )
      : [];
  const noteLines = [
    ...(changes?.removed.map((r) => t('macros.bindingRemoved', r)) ?? []),
    ...(changes?.followed.map((label) => t('macros.defaultFollowed', { label })) ?? []),
    ...unused.map((label) => t('macros.workshop.unused', { label })),
  ];

  // --- Zwischenstand gegen Absturz ---------------------------------------------------------------
  const latest = useLatest({ workshop, base, checksum });
  /** Liegt (vermutlich) ein Zwischenstand auf der Platte? */
  const hasDraft = useRef(session.fromDraft);
  const [draftError, setDraftError] = useState<string | null>(null);
  const writeDraft = async (): Promise<void> => {
    const current = adapter.settledState;
    if (current === null) return;
    const now = latest.current;
    const result = compute(now.workshop, current);
    // Ungültiger Zwischenschritt: Der letzte gültige Stand bleibt liegen.
    if (!result.ok) return;
    if (sameMacro(result.value.macro, now.base)) {
      if (!hasDraft.current) return;
      hasDraft.current = false;
      await api.userLibraries.discardMacroDraft({ macroId: now.base.id });
      return;
    }
    hasDraft.current = true;
    const saved = await api.userLibraries.saveMacroDraft({
      draft: {
        macro: result.value.macro,
        baseChecksum: now.checksum,
        savedAt: new Date().toISOString(),
      },
    });
    setDraftError(saved.ok ? null : describe(saved.error));
  };
  const writeRef = useLatest(writeDraft);
  const [writer] = useState(createDraftWriter);
  useEffect(() => {
    writer.changed(() => writeRef.current());
  }, [writer, writeRef, state]);
  useEffect(() => {
    const flush = (): void => {
      void writer.flush();
    };
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, [writer]);

  // --- Speichern und Schließen -------------------------------------------------------------------
  const showError = (error: EcadError): void => {
    setMessage({ text: describe(error), kind: 'error' });
  };

  /** Strg+S, Menü und Knopf: erst prüfen, dann fragen. Geschrieben wird nur die Makrodatei. */
  const requestSave = async (): Promise<void> => {
    // Eine angefangene Eingabe im Eigenschaftenfeld zählt mit.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    controller?.cancel();
    const current = adapter.state;
    if (current === null || saving) return;
    const result = compute(workshop, current);
    if (!result.ok) {
      showError(result.error);
      return;
    }
    if (sameMacro(result.value.macro, base)) {
      setMessage({ text: t('macros.workshop.nothingToSave'), kind: 'info' });
      return;
    }
    const stored = await storedMacro(api.extensions, base.id);
    if (!stored.ok) {
      showError(stored.error);
      return;
    }
    const { missing } = stored.value;
    setPrompt(
      missing || stored.value.checksum !== checksum
        ? { type: 'changed', macro: result.value.macro, missing }
        : { type: 'save', macro: result.value.macro },
    );
  };

  const write = async (macro: Macro, expected: string | null): Promise<void> => {
    setPrompt(null);
    setSaving(true);
    try {
      // Zwischen Rückfrage und Bestätigen kann sich die Datei geändert haben.
      if (expected !== null) {
        const stored = await storedMacro(api.extensions, macro.id);
        if (!stored.ok) {
          showError(stored.error);
          return;
        }
        if (stored.value.checksum !== expected) {
          setPrompt({ type: 'changed', macro, missing: stored.value.missing });
          return;
        }
      }
      const saved = await api.extensions.saveMacro({ macro });
      if (!saved.ok) {
        showError(saved.error);
        return;
      }
      const written = await api.extensions.getMacro({ id: macro.id });
      const next = written.ok ? written.value : macro;
      const reopened = openMacroWorkshop(next);
      if (!reopened.ok) {
        showError(reopened.error);
        return;
      }
      const previousId = base.id;
      latest.current = { workshop: reopened.value, base: next, checksum: macroChecksum(next) };
      setWorkshop(reopened.value);
      setBase(next);
      setChecksum(macroChecksum(next));
      hasDraft.current = false;
      await api.userLibraries.discardMacroDraft({ macroId: previousId });
      setMessage({ text: t('macros.saved', { name: next.name }), kind: 'info' });
      writer.changed(() => writeRef.current());
    } finally {
      setSaving(false);
    }
  };

  const discardAndClose = async (): Promise<void> => {
    setPrompt(null);
    await writer.stop();
    if (hasDraft.current || dirty) {
      await api.userLibraries.discardMacroDraft({ macroId: base.id });
    }
    props.onClose();
  };
  const requestClose = (): void => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    controller?.cancel();
    const current = adapter.state;
    const result = current === null ? null : compute(workshop, current);
    const changed = result !== null && !(result.ok && sameMacro(result.value.macro, base));
    if (changed) {
      setPrompt({ type: 'discard' });
    } else void discardAndClose();
  };

  // --- Bibliothek --------------------------------------------------------------------------------
  const [catalog] = useState(() => new CatalogStore());
  useEffect(() => {
    let live = true;
    const load = async (): Promise<void> => {
      const listing = await api.userLibraries.listLibraries(undefined);
      if (!listing.ok) return;
      for (const library of listing.value.libraries) {
        const file = await api.userLibraries.getLibrary({ libraryId: library.libraryId });
        if (live && file.ok) catalog.addLibrary(file.value);
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, [api, catalog]);

  // --- Zeichenfläche -----------------------------------------------------------------------------
  const subscribeStatus = controller?.subscribeStatus ?? noopSubscribe;
  const tool = useSyncExternalStore(
    subscribeStatus,
    () => controller?.getStatus().tool ?? 'select',
  );
  const selectionRevision = useSyncExternalStore(
    subscribeStatus,
    () => controller?.getStatus().selectionRevision ?? 0,
  );
  const gridVisible = useSyncExternalStore(
    subscribeStatus,
    () => controller?.getStatus().gridVisible ?? true,
  );
  const snapEnabled = useSyncExternalStore(
    subscribeStatus,
    () => controller?.getStatus().snapEnabled ?? true,
  );
  const linePresetKey = useSyncExternalStore(
    subscribeStatus,
    () => controller?.getStatus().linePreset?.key ?? null,
  );
  const canUndo = adapter.editor?.canUndo() ?? false;
  const canRedo = adapter.editor?.canRedo() ?? false;
  const pageId: EntityId = workshop.pageId;
  const discipline =
    state === null || !state.pages.has(pageId) ? base.discipline : getPageDiscipline(state, pageId);
  const electrical = discipline === 'electrical';
  const linePresets = LinePresets.filter((p) => p.discipline === discipline);

  const [projectInfo] = useState<ProjectInfo>(() => {
    const now = new Date().toISOString();
    return {
      projectId: WorkshopProjectId,
      name: session.workshop.retained.source.name,
      description: '',
      createdAt: now,
      modifiedAt: now,
      createdWithAppVersion: '0.0.0',
    };
  });
  const context = useLatest({ translate: (key: string) => t(key), language, projectInfo });
  const getContext = () => context.current;

  const focusCanvas = (): void => {
    rootRef.current?.querySelector<HTMLElement>('[data-testid="ws-surface"]')?.focus();
  };
  const startTool = (kind: ToolKind): void => {
    if (kind === 'potentialConnector') setPrompt({ type: 'potential' });
    else if (kind === 'continuation') setPrompt({ type: 'continuation' });
    else controller?.setTool(kind);
    focusCanvas();
  };
  const place = (source: SymbolSource): void => {
    focusCanvas();
    controller?.startPlacement({ source, device: 'auto' });
  };

  const callbacks: EditorCallbacks = {
    promptText: () =>
      new Promise((resolve) => {
        setPrompt({ type: 'text', resolve });
      }),
    onError: showError,
    onContextMenu: (position) => {
      setMenu(position);
    },
    onShowLibrary: () => {
      setLibraryFocus((n) => n + 1);
    },
  };

  const flowUi: DesignationFlowUi = {
    askAssign: (label) =>
      new Promise((resolve) => {
        setPrompt({
          type: 'ask',
          title: t('devices.assignTitle'),
          message: t('devices.assignMessage', { device: label }),
          yesLabel: t('devices.assignYes'),
          resolve,
        });
      }),
    // Strukturknoten stehen nicht im Makro.
    askCreate: () => Promise.resolve(false),
    showError,
    labelOfDevice: (current, deviceId) => {
      const device = current.devices.get(deviceId);
      return device === undefined ? '' : createStateDesignationFormatter(current)(device);
    },
  };
  const applyEdit = (target: PropertyTarget, edits: readonly PropertyEdit[]): void => {
    void applyPropertyEdit(adapter, target, edits, flowUi);
  };
  const propertyTarget = useMemo<PropertyTarget | null>(() => {
    const ids = controller?.getSelectionIds() ?? [];
    return ids.length > 0 ? { type: 'objects', ids } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selectionRevision zählt Auswahländerungen
  }, [controller, selectionRevision]);

  // --- Menübefehle -------------------------------------------------------------------------------
  const handleCommand = (command: EditorMenuCommand): void => {
    // Eine Rückfrage (oder ein Fenster darüber) lässt die Befehle liegen.
    if (controller === null || prompt !== null || !focus.isTop()) return;
    switch (command) {
      case 'save':
        void requestSave();
        break;
      case 'undo':
        controller.undo();
        break;
      case 'redo':
        controller.redo();
        break;
      case 'delete':
        controller.deleteSelection();
        break;
      case 'deleteAndCloseWires':
        controller.deleteAndClose();
        break;
      case 'selectAll':
        controller.selectAll();
        break;
      case 'cut':
        controller.cut();
        break;
      case 'copy':
        controller.copy();
        break;
      case 'paste':
        controller.startPaste();
        break;
      case 'duplicate':
        controller.duplicateSelection();
        break;
      case 'rotate':
      case 'mirrorHorizontal':
      case 'mirrorVertical':
        controller.transformSelection(command);
        break;
      case 'zoomToFit':
        controller.zoomToFit();
        break;
      case 'zoomIn':
        controller.zoomStep(1);
        break;
      case 'zoomOut':
        controller.zoomStep(-1);
        break;
      case 'toggleGrid':
        controller.toggleGrid();
        break;
      case 'toggleSnap':
        controller.toggleSnap();
        break;
      case 'toggleWireColors':
        controller.toggleWireColors();
        break;
      case 'placeSymbol':
        setLibraryFocus((n) => n + 1);
        break;
      case 'drawWire':
        if (electrical) controller.setTool('wire');
        break;
      case 'placePotentialConnector':
        if (electrical) startTool('potentialConnector');
        break;
      case 'placeContinuation':
        if (electrical) startTool('continuation');
        break;
      case 'rerouteWires':
        controller.rerouteSelection();
        break;
      case 'highlightNet':
        controller.highlightNetOfSelection();
        break;
      case 'resetText':
        controller.resetSelectedText();
        break;
      case 'resetAllTexts':
        controller.resetSelectionTexts();
        break;
      case 'insertImage':
        // Die Bilddaten lägen im Projekt, nicht im Makro.
        setMessage({ text: t('macros.workshop.noImages'), kind: 'info' });
        break;
      default:
        break;
    }
  };
  const handleRef = useLatest(handleCommand);
  useEffect(
    () =>
      pushMenuTarget({
        handle: (command) => {
          handleRef.current(command);
        },
        menuState: (): Partial<EditorMenuState> => {
          const status = controller?.getStatus();
          const info = controller?.selectionInfo();
          return {
            canUndo: adapter.editor?.canUndo() ?? false,
            canRedo: adapter.editor?.canRedo() ?? false,
            hasSelection: (status?.selectionCount ?? 0) > 0,
            gridVisible: status?.gridVisible ?? true,
            snapEnabled: status?.snapEnabled ?? true,
            canPaste: clipboard.get() !== null,
            canTransform: info?.transformable ?? false,
            hasDeviceSelection: false,
            hasWireSelection: (info?.wireIds.length ?? 0) > 0,
            wireColorsVisible: status?.wireColors ?? false,
            electricalPage: controller?.discipline === 'electrical',
            canCloseWires: status?.canCloseWires ?? false,
            canResetText: status?.canResetText ?? false,
            canResetAllTexts: status?.canResetAllTexts ?? false,
          };
        },
        subscribe: (listener) => {
          const offs = [controller?.subscribeStatus(listener), clipboard.subscribe(listener)];
          return () => {
            for (const off of offs) off?.();
          };
        },
      }),
    [adapter, clipboard, controller, handleRef],
  );

  const contextItems = (): ContextMenuItem[] => {
    const info = controller?.selectionInfo();
    const has = (info?.count ?? 0) > 0;
    const transformable = info?.transformable === true;
    const item = (
      id: string,
      disabled: boolean,
      onSelect: (editor: EditorController) => void,
      separator = false,
    ): ContextMenuItem => ({
      id,
      label: t(`menu.edit.${id}`),
      disabled,
      separator,
      onSelect: () => {
        if (controller !== null) onSelect(controller);
      },
    });
    return [
      item('cut', !has, (c) => {
        c.cut();
      }),
      item('copy', !has, (c) => c.copy()),
      item('paste', clipboard.get() === null, (c) => c.startPaste()),
      item('duplicate', !has, (c) => {
        c.duplicateSelection();
      }),
      item(
        'rotate',
        !transformable,
        (c) => {
          c.transformSelection('rotate');
        },
        true,
      ),
      item('mirrorHorizontal', !transformable, (c) => {
        c.transformSelection('mirrorHorizontal');
      }),
      item('mirrorVertical', !transformable, (c) => {
        c.transformSelection('mirrorVertical');
      }),
      item(
        'delete',
        !has,
        (c) => {
          c.deleteSelectedObjects();
        },
        true,
      ),
    ];
  };

  const toolButtons = ToolKinds.filter(
    (kind) => electrical || !['wire', 'potentialConnector', 'continuation', 'net'].includes(kind),
  );

  return (
    <div
      ref={rootRef}
      className="macro-workshop"
      data-testid="macro-workshop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
    >
      <header className="macro-workshop-head">
        <h2 id={titleId}>{t('macros.workshopTitle', { name: base.name })}</h2>
        <span
          className={dirty ? 'macro-workshop-dirty' : 'hint'}
          data-testid="macro-workshop-state"
          data-dirty={dirty}
          role="status"
        >
          {t(dirty ? 'macros.workshop.dirty' : 'macros.workshop.clean')}
        </span>
        <button
          type="button"
          className="primary"
          data-testid="macro-workshop-save"
          disabled={saving}
          onClick={() => void requestSave()}
        >
          {t('macros.saveBack')}
        </button>
        <button type="button" data-testid="macro-workshop-close" onClick={requestClose}>
          {t('dialogs.close')}
        </button>
      </header>
      <div className="toolbar macro-workshop-tools">
        <div className="tools" role="toolbar" aria-label={t('tools.label')}>
          {toolButtons.map((kind) => (
            <button
              key={kind}
              type="button"
              data-testid={`ws-tool-${kind}`}
              aria-pressed={tool === kind}
              className={tool === kind ? 'active' : undefined}
              title={t(`tools.hint.${kind}`)}
              onClick={() => {
                startTool(kind);
              }}
            >
              {t(`tools.${kind}`)}
            </button>
          ))}
        </div>
        {linePresets.length === 0 ? null : (
          <label className="line-preset">
            {t('linePresets.label')}
            <select
              data-testid="ws-line-preset"
              value={linePresetKey ?? ''}
              onChange={(e) => {
                controller?.setLinePreset(e.target.value);
                e.target.blur();
              }}
            >
              {linePresets.map((p) => (
                <option key={p.key} value={p.key}>
                  {t(`linePresets.${p.key}`)}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="tools">
          <button
            type="button"
            data-testid="ws-undo"
            disabled={!canUndo}
            onClick={() => {
              controller?.undo();
            }}
          >
            {t('menu.edit.undo')}
          </button>
          <button
            type="button"
            data-testid="ws-redo"
            disabled={!canRedo}
            onClick={() => {
              controller?.redo();
            }}
          >
            {t('menu.edit.redo')}
          </button>
          <button
            type="button"
            aria-pressed={gridVisible}
            className={gridVisible ? 'active' : undefined}
            onClick={() => {
              controller?.toggleGrid();
            }}
          >
            {t('menu.view.grid')}
          </button>
          <button
            type="button"
            aria-pressed={snapEnabled}
            className={snapEnabled ? 'active' : undefined}
            onClick={() => {
              controller?.toggleSnap();
            }}
          >
            {t('menu.view.snap')}
          </button>
          <button
            type="button"
            data-testid="ws-zoom-fit"
            onClick={() => {
              controller?.zoomToFit();
            }}
          >
            {t('menu.view.zoomFit')}
          </button>
        </div>
      </div>
      <div className="macro-workshop-body">
        <div className="macro-workshop-library">
          <SymbolLibraryPanel
            store={catalog}
            state={state}
            language={language}
            enabled={state !== null}
            discipline={discipline}
            pageKind={state?.pages.get(pageId)?.kind ?? null}
            focusSignal={libraryFocus}
            assignTarget={null}
            onClearAssignTarget={() => undefined}
            onPlace={place}
          />
        </div>
        <main className="workspace">
          <EditorSurface
            secondary
            adapter={adapter}
            getContext={getContext}
            callbacks={callbacks}
            clipboard={clipboard}
            images={imageCache}
            acceptsKeys={() => focus.isTop() && document.querySelector('[role="menu"]') === null}
            onController={setController}
            onLog={() => undefined}
          />
        </main>
        <aside className="macro-workshop-side" aria-label={t('inspector.panelTitle')}>
          {noteLines.length === 0 && outcome?.ok !== false && draftError === null ? null : (
            <section className="macro-workshop-notes" data-testid="macro-workshop-notes">
              <h3>{t('macros.workshop.notes')}</h3>
              {outcome?.ok === false ? (
                <p className="macro-bad">
                  {describe(outcome.error)} {t('macros.workshop.keptDraft')}
                </p>
              ) : null}
              {draftError === null ? null : <p className="macro-bad">{draftError}</p>}
              {noteLines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </section>
          )}
          <h3>{t('inspector.panelTitle')}</h3>
          <PropertyPanel state={state} target={propertyTarget} onEdit={applyEdit} />
        </aside>
      </div>
      <footer className="macro-workshop-status">
        {message === null ? (
          <span className="hint">{t('macros.workshop.hint')}</span>
        ) : (
          <span
            className={message.kind === 'error' ? 'macro-bad' : undefined}
            data-testid="macro-workshop-message"
            role="status"
          >
            {message.text}
          </span>
        )}
      </footer>

      {menu === null ? null : (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={contextItems()}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
      {renderPrompt()}
    </div>
  );

  function renderPrompt() {
    if (prompt === null) return null;
    const closePrompt = (): void => {
      setPrompt(null);
    };
    switch (prompt.type) {
      case 'save':
        return (
          <Modal
            title={t('macros.saveBack')}
            testId="macro-save"
            onClose={closePrompt}
            onSubmit={() => void write(prompt.macro, checksum)}
            submitLabel={t('macros.workshop.replace')}
          >
            <p>{t('macros.workshop.saveConfirm', { name: prompt.macro.name })}</p>
            {noteLines.map((line) => (
              <p key={line} className="hint">
                {line}
              </p>
            ))}
          </Modal>
        );
      case 'changed':
        return (
          <Modal
            title={t('macros.saveBack')}
            testId="macro-changed"
            onClose={closePrompt}
            onSubmit={() => void write(prompt.macro, null)}
            submitLabel={t('macros.workshop.replace')}
          >
            <p className="macro-bad">
              {t(prompt.missing ? 'macros.workshop.deletedMeanwhile' : 'macros.changedMeanwhile')}
            </p>
            <p>{t('macros.workshop.changedChoice')}</p>
            <div className="row">
              <button
                type="button"
                data-testid="macro-save-as-new"
                onClick={() => {
                  const copy = asNewMacro(
                    prompt.macro,
                    t('macros.workshop.copySuffix'),
                    crypto.randomUUID(),
                  );
                  void write(copy, null);
                }}
              >
                {t('macros.workshop.saveAsNew')}
              </button>
            </div>
          </Modal>
        );
      case 'discard':
        return (
          <Modal
            title={t('macros.workshop.discardTitle')}
            testId="macro-discard"
            onClose={closePrompt}
            onSubmit={() => void discardAndClose()}
            submitLabel={t('macros.workshop.discard')}
            cancelLabel={t('macros.workshop.keepEditing')}
          >
            <p>{t('macros.workshop.discardMessage', { name: base.name })}</p>
          </Modal>
        );
      case 'text':
        return (
          <TextPrompt
            onCancel={() => {
              prompt.resolve(null);
              closePrompt();
            }}
            onSubmit={(text) => {
              prompt.resolve(text);
              closePrompt();
            }}
          />
        );
      case 'potential':
        return state === null ? null : (
          <PotentialChoiceDialog
            state={state}
            onCancel={closePrompt}
            onChoose={(assignment) => {
              closePrompt();
              controller?.startPotentialConnector(assignment);
            }}
          />
        );
      case 'continuation':
        return (
          <ContinuationDialog
            initial=""
            onCancel={closePrompt}
            onSubmit={(name) => {
              closePrompt();
              controller?.startContinuation(name);
            }}
          />
        );
      case 'ask':
        return (
          <AskDialog
            title={prompt.title}
            message={prompt.message}
            testId="macro-workshop-ask"
            yesLabel={prompt.yesLabel}
            onYes={() => {
              prompt.resolve(true);
              closePrompt();
            }}
            onNo={() => {
              prompt.resolve(false);
              closePrompt();
            }}
          />
        );
    }
  }
}
