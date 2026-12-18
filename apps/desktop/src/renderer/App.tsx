import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  addTitleBlockTemplate,
  copyTitleBlockTemplate,
  createLayer,
  createPage,
  createStructureNode,
  deleteLayer,
  deletePage,
  deleteStructureNode,
  deleteTitleBlockTemplate,
  duplicatePage,
  removeProjectProperty,
  renameTitleBlockTemplate,
  setProjectProperty,
  updateLayer,
  updatePage,
  updateSettings,
  updateStructureNode,
} from '@ecad/core';
import {
  TitleBlockFormat,
  type AppSettings,
  type Command,
  type EcadError,
  type EcadRendererApi,
  type EditorMenuCommand,
  type EditorMenuState,
  type EntityId,
  type Layer,
  type Page,
  type StructureAspect,
  type StructureNode,
} from '@ecad/core/contracts';
import { PageDialog } from './dialogs/PageDialog';
import { ProjectDialog, type ProjectDialogResult } from './dialogs/ProjectDialog';
import { ConfirmDialog, TextPrompt } from './dialogs/SmallDialogs';
import { StructureDialog } from './dialogs/StructureDialog';
import { TemplatesDialog } from './dialogs/TemplatesDialog';
import { DocumentAdapter } from './document/DocumentAdapter';
import type { EditorController } from './editor/EditorController';
import { EditorSurface } from './editor/EditorSurface';
import { describeError } from './errors';
import { LayerPanel } from './panels/LayerPanel';
import { Navigator, type NavSelection } from './panels/Navigator';
import { StatusBar } from './panels/StatusBar';
import { Toolbar } from './panels/Toolbar';
import { useLatest } from './ui/useLatest';
import { useProjectState, useSettingsChanged } from './useProjectState';

export interface AppProps {
  readonly api: EcadRendererApi;
}

type Dialog =
  | {
      readonly type: 'structure';
      readonly node: StructureNode | null;
      readonly aspect: StructureAspect;
      readonly parentId: EntityId | null;
    }
  | { readonly type: 'page'; readonly pageId: EntityId }
  | { readonly type: 'project' }
  | { readonly type: 'templates' }
  | { readonly type: 'confirm'; readonly message: string; readonly action: () => void }
  | { readonly type: 'text'; readonly resolve: (text: string | null) => void };

interface Message {
  readonly text: string;
  readonly kind: 'error' | 'info';
}

const EDITABLE_COMMANDS: Partial<Record<EditorMenuCommand, string>> = {
  undo: 'undo',
  redo: 'redo',
  delete: 'delete',
  selectAll: 'selectAll',
};

function isTextInputFocused(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  );
}

/** Arbeitsfenster: Werkzeugleiste, Seitenbaum, Zeichenfläche, Layer-Panel, Statusleiste, Dialoge. */
export function App({ api }: AppProps) {
  const { t, i18n } = useTranslation();
  const project = useProjectState(api);
  const [controller, setController] = useState<EditorController | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [message, setMessage] = useState<Message | null>(null);

  const describe = useCallback(
    (error: EcadError): string =>
      describeError(
        (key, params) => (params === undefined ? i18n.t(key) : i18n.t(key, params)),
        (key) => i18n.exists(key),
        error,
      ),
    [i18n],
  );
  const describeRef = useLatest(describe);
  const tRef = useLatest(t);

  const adapter = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs -- die Rückrufe laufen erst nach dem Rendern
      new DocumentAdapter({
        api: api.document,
        onError: (error, kind) => {
          const text = describeRef.current(error);
          setMessage({
            text: kind === 'sync' ? `${tRef.current('feedback.resync')} ${text}` : text,
            kind: 'error',
          });
        },
        log: (text, context) => {
          api.log.write('warn', text, context);
        },
      }),
    [api, describeRef, tRef],
  );
  useEffect(() => {
    adapter.start();
    return () => {
      adapter.dispose();
    };
  }, [adapter]);

  const state = useSyncExternalStore(adapter.subscribe, () => adapter.state);

  const onSettings = useCallback(
    (settings: AppSettings) => {
      void i18n.changeLanguage(settings.language);
    },
    [i18n],
  );
  useSettingsChanged(api, onSettings);

  const open = project.status === 'open';
  const projectInfo = open ? project.info : null;
  const projectName = projectInfo?.name ?? null;

  // --- Kontext für die Szene (Projektname, Sprache, Übersetzer) ---------------------------
  const contextRef = useLatest({ projectInfo, i18n });
  const getContext = useCallback(
    () => ({
      projectInfo: contextRef.current.projectInfo,
      translate: (key: string) => contextRef.current.i18n.t(key),
      language: contextRef.current.i18n.language === 'en' ? ('en' as const) : ('de' as const),
    }),
    [contextRef],
  );
  useEffect(() => {
    controller?.refresh();
  }, [controller, projectInfo?.name, projectInfo?.description, i18n.language]);

  const showError = useCallback(
    (error: EcadError) => {
      setMessage({ text: describeRef.current(error), kind: 'error' });
    },
    [describeRef],
  );

  const callbacks = useMemo(
    () => ({
      promptText: () =>
        new Promise<string | null>((resolve) => {
          setDialog({ type: 'text', resolve });
        }),
      onError: showError,
    }),
    [showError],
  );

  // --- Menü: Befehle ausführen und Zustand melden -----------------------------------------
  const closeDialog = useCallback(() => {
    setDialog(null);
  }, []);

  useEffect(
    () =>
      api.document.onMenuCommand(({ command }) => {
        if (isTextInputFocused()) {
          const native = EDITABLE_COMMANDS[command];
          if (native !== undefined) {
            // Menü-Kürzel (Strg+Z, Entf …) greifen auch in Textfeldern: nativ ausführen.
            // eslint-disable-next-line @typescript-eslint/no-deprecated -- einzige Möglichkeit für Undo in Eingabefeldern
            document.execCommand(native);
            return;
          }
        }
        if (document.querySelector('[role="dialog"]') !== null) return;
        switch (command) {
          case 'undo':
            controller?.undo();
            break;
          case 'redo':
            controller?.redo();
            break;
          case 'delete':
            controller?.deleteSelection();
            break;
          case 'selectAll':
            controller?.selectAll();
            break;
          case 'zoomToFit':
            controller?.zoomToFit();
            break;
          case 'zoomIn':
            controller?.zoomStep(1);
            break;
          case 'zoomOut':
            controller?.zoomStep(-1);
            break;
          case 'toggleGrid':
            controller?.toggleGrid();
            break;
          case 'toggleSnap':
            controller?.toggleSnap();
            break;
          case 'projectProperties':
            if (adapter.state !== null) setDialog({ type: 'project' });
            break;
          case 'pageProperties': {
            const pageId = controller?.pageId;
            if (pageId !== null && pageId !== undefined) setDialog({ type: 'page', pageId });
            break;
          }
        }
      }),
    [api, adapter, controller],
  );

  const lastMenuState = useRef('');
  useEffect(() => {
    const publish = (): void => {
      const editor = adapter.editor;
      const status = controller?.getStatus();
      const next: EditorMenuState = {
        canUndo: editor?.canUndo() ?? false,
        canRedo: editor?.canRedo() ?? false,
        undoLabelKey: editor?.undoLabelKey() ?? null,
        redoLabelKey: editor?.redoLabelKey() ?? null,
        hasSelection: (status?.selectionCount ?? 0) > 0,
        gridVisible: status?.gridVisible ?? true,
        snapEnabled: status?.snapEnabled ?? true,
      };
      const json = JSON.stringify(next);
      if (json === lastMenuState.current) return;
      lastMenuState.current = json;
      api.document.sendMenuState(next);
    };
    publish();
    const offAdapter = adapter.subscribe(publish);
    const offStatus = controller?.subscribeStatus(publish);
    return () => {
      offAdapter();
      offStatus?.();
    };
  }, [api, adapter, controller]);

  // --- Befehle der Oberfläche -------------------------------------------------------------
  const execute = useCallback(
    (command: Command): EcadError | null => {
      const result = adapter.execute(command);
      return result.ok ? null : result.error;
    },
    [adapter],
  );
  const run = useCallback(
    (command: Command) => {
      const failure = execute(command);
      if (failure !== null) showError(failure);
    },
    [execute, showError],
  );

  const status = useSyncExternalStore(
    controller?.subscribeStatus ?? (() => () => undefined),
    controller?.getStatus ?? (() => null),
  );
  const currentPageId = status?.pageId ?? null;

  const structureContext = (selection: NavSelection) => {
    if (selection === null || state === null) return { functionNodeId: null, locationNodeId: null };
    if (selection.type === 'structure') {
      return selection.aspect === 'function'
        ? { functionNodeId: selection.id, locationNodeId: null }
        : { functionNodeId: null, locationNodeId: selection.id };
    }
    const page = state.pages.get(selection.id);
    return {
      functionNodeId: page?.functionNodeId ?? null,
      locationNodeId: page?.locationNodeId ?? null,
    };
  };

  const onNewPage = (selection: NavSelection): void => {
    const result = adapter.execute(createPage(structureContext(selection)));
    if (!result.ok) {
      showError(result.error);
      return;
    }
    const created = result.value.changes.find((c) => c.kind === 'page');
    if (created !== undefined) controller?.setPage(created.id);
  };

  const onDelete = (selection: NavSelection): void => {
    if (selection === null || state === null) return;
    if (selection.type === 'page') {
      const page = state.pages.get(selection.id);
      if (page === undefined) return;
      setDialog({
        type: 'confirm',
        message: t('navigator.confirmDeletePage', {
          name: page.title === '' ? String(page.number) : page.title,
        }),
        action: () => {
          run(deletePage(selection.id));
        },
      });
    } else {
      const node = state.structureNodes.get(selection.id);
      if (node === undefined) return;
      setDialog({
        type: 'confirm',
        message: t('navigator.confirmDeleteNode', { name: node.code }),
        action: () => {
          run(deleteStructureNode(selection.id));
        },
      });
    }
  };

  const onEdit = (selection: NavSelection): void => {
    if (selection === null || state === null) return;
    if (selection.type === 'page') {
      setDialog({ type: 'page', pageId: selection.id });
    } else {
      const node = state.structureNodes.get(selection.id);
      if (node !== undefined) {
        setDialog({ type: 'structure', node, aspect: node.aspect, parentId: node.parentId });
      }
    }
  };

  const onUpdateLayer = (id: EntityId, patch: Partial<Layer>): void => {
    run(updateLayer(id, patch));
  };
  const onCreateLayer = (): void => {
    if (state === null) return;
    run(
      createLayer({
        name: t('layerPanel.newName', { number: state.layers.size + 1 }),
        color: '#2a9d8f',
      }),
    );
  };

  const submitProject = async (result: ProjectDialogResult): Promise<EcadError | null> => {
    if (state === null || projectInfo === null) return null;
    if (result.name !== projectInfo.name || result.description !== projectInfo.description) {
      const updated = await api.project.updateInfo({
        name: result.name,
        description: result.description,
      });
      if (!updated.ok) return updated.error;
    }
    const commands: Command[] = [];
    for (const [key, value] of Object.entries(result.properties)) {
      if (state.properties.get(key)?.value !== value) commands.push(setProjectProperty(key, value));
    }
    for (const key of state.properties.keys()) {
      if (!(key in result.properties)) commands.push(removeProjectProperty(key));
    }
    const changed = Object.fromEntries(
      Object.entries(result.settings).filter(
        ([key, value]) => state.settings[key as keyof typeof state.settings] !== value,
      ),
    );
    if (Object.keys(changed).length > 0) commands.push(updateSettings(changed));
    if (commands.length > 0) {
      const tx = adapter.beginTransaction('commands.editProjectProperties');
      if (!tx.ok) return tx.error;
      for (const command of commands) {
        const step = tx.value.execute(command);
        if (!step.ok) {
          tx.value.rollback();
          return step.error;
        }
      }
      const committed = tx.value.commit();
      if (!committed.ok) return committed.error;
    }
    setDialog(null);
    return null;
  };

  // --- Dialoge ----------------------------------------------------------------------------
  const renderDialog = () => {
    if (dialog === null) return null;
    switch (dialog.type) {
      case 'confirm':
        return (
          <ConfirmDialog
            message={dialog.message}
            onCancel={closeDialog}
            onConfirm={() => {
              dialog.action();
              setDialog(null);
            }}
          />
        );
      case 'text':
        return (
          <TextPrompt
            onCancel={() => {
              dialog.resolve(null);
              setDialog(null);
            }}
            onSubmit={(text) => {
              dialog.resolve(text);
              setDialog(null);
            }}
          />
        );
      case 'structure':
        if (state === null) return null;
        return (
          <StructureDialog
            state={state}
            node={dialog.node}
            initialAspect={dialog.aspect}
            initialParentId={dialog.parentId}
            describe={describe}
            onClose={closeDialog}
            onSubmit={(input) => {
              const failure = execute(
                dialog.node === null
                  ? createStructureNode({
                      aspect: input.aspect,
                      parentId: input.parentId,
                      code: input.code,
                      description: input.description,
                    })
                  : updateStructureNode(dialog.node.id, {
                      code: input.code,
                      description: input.description,
                    }),
              );
              if (failure === null) setDialog(null);
              return failure;
            }}
          />
        );
      case 'page': {
        const page: Page | undefined = state?.pages.get(dialog.pageId);
        if (state === null || page === undefined) return null;
        return (
          <PageDialog
            state={state}
            page={page}
            describe={describe}
            onClose={closeDialog}
            onSubmit={(patch) => {
              const failure = execute(updatePage(page.id, patch));
              if (failure === null) setDialog(null);
              return failure;
            }}
          />
        );
      }
      case 'project':
        if (state === null || projectInfo === null) return null;
        return (
          <ProjectDialog
            state={state}
            info={projectInfo}
            describe={describe}
            onClose={closeDialog}
            onSubmit={submitProject}
          />
        );
      case 'templates':
        if (state === null) return null;
        return (
          <TemplatesDialog
            state={state}
            describe={describe}
            onClose={closeDialog}
            onImport={async () => {
              const imported = await api.document.importTitleBlock();
              if (!imported.ok) {
                return imported.error.code === 'CANCELLED' ? null : imported.error;
              }
              return execute(addTitleBlockTemplate(imported.value.name, imported.value.definition));
            }}
            onExport={async (id) => {
              const template = state.titleBlockTemplates.get(id);
              if (template === undefined) return null;
              const exported = await api.document.exportTitleBlock({
                file: {
                  format: TitleBlockFormat.id,
                  formatVersion: TitleBlockFormat.version,
                  name: template.name,
                  definition: template.definition,
                },
              });
              if (exported.ok) return null;
              return exported.error.code === 'CANCELLED' ? null : exported.error;
            }}
            onCopy={(id, name) => execute(copyTitleBlockTemplate(id, name))}
            onRename={(id, name) => execute(renameTitleBlockTemplate(id, name))}
            onDelete={(id) => execute(deleteTitleBlockTemplate(id))}
          />
        );
    }
  };

  const enabled = open && controller !== null;
  return (
    <div className="app">
      <Toolbar
        tool={status?.tool ?? 'select'}
        gridVisible={status?.gridVisible ?? true}
        snapEnabled={status?.snapEnabled ?? true}
        enabled={enabled}
        projectName={projectName}
        onTool={(tool) => controller?.setTool(tool)}
        onToggleGrid={() => controller?.toggleGrid()}
        onToggleSnap={() => controller?.toggleSnap()}
        onZoomFit={() => controller?.zoomToFit()}
        onTemplates={() => {
          setDialog({ type: 'templates' });
        }}
        onProjectProperties={() => {
          setDialog({ type: 'project' });
        }}
      />
      <div className="main">
        <Navigator
          state={state}
          currentPageId={currentPageId}
          onOpenPage={(id) => controller?.setPage(id)}
          onNewStructure={(aspect, selection) => {
            const parentId =
              selection?.type === 'structure' && selection.aspect === aspect ? selection.id : null;
            setDialog({ type: 'structure', node: null, aspect, parentId });
          }}
          onNewPage={onNewPage}
          onEdit={onEdit}
          onDuplicate={(id) => {
            run(duplicatePage(id));
          }}
          onDelete={onDelete}
        />
        <main className="workspace" data-testid="workspace">
          <EditorSurface
            adapter={adapter}
            getContext={getContext}
            callbacks={callbacks}
            onController={setController}
            onLog={(text, context) => {
              api.log.write('warn', text, context);
            }}
          />
          {open ? null : <p className="empty-hint">{t('project.none')}</p>}
        </main>
        <LayerPanel
          state={state}
          onUpdate={onUpdateLayer}
          onCreate={onCreateLayer}
          onDelete={(id) => {
            run(deleteLayer(id));
          }}
        />
      </div>
      <StatusBar
        project={project}
        controller={controller}
        message={message}
        onDismissMessage={() => {
          setMessage(null);
        }}
      />
      {renderDialog()}
    </div>
  );
}
