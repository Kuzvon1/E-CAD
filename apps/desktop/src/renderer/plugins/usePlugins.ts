/** Verbindet den `PluginRunner` mit der Oberfläche der App (M11). */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  CsvDialectDefinitions,
  type CsvDialect,
  type DocumentState,
  type EcadError,
  type EcadExtensionApi,
  type EcadRendererApiM3,
  type EcadRendererApiM11,
  type PageObject,
  type ProjectInfo,
  type PluginTable,
  type UserScript,
} from '@ecad/core/contracts';
import { getElectricalObjectIds } from '@ecad/core';
import type { DocumentAdapter } from '../document/DocumentAdapter';
import type { EditorController } from '../editor/EditorController';
import { useLatest } from '../ui/useLatest';
import { createPluginRunner, type PluginRunnerState, type PluginStart } from './runner';

export interface PluginsUiOptions {
  readonly api: EcadRendererApiM3;
  readonly adapter: DocumentAdapter;
  readonly controller: EditorController | null;
  readonly projectInfo: ProjectInfo | null;
  readonly describe: (error: EcadError) => string;
  readonly showError: (error: EcadError) => void;
  /** Ein Plugin zeigt eine Tabelle: Fenster davor schließen. */
  readonly onTable: () => void;
}

export interface PluginsUi {
  readonly api: EcadExtensionApi;
  readonly state: PluginRunnerState;
  readonly panelOpen: boolean;
  readonly lastScriptId: string | null;
  readonly run: (start: PluginStart) => void;
  readonly runScript: (script: UserScript) => Promise<EcadError | null>;
  readonly stop: (instanceId: string) => void;
  readonly answer: (promptId: number, values: Readonly<Record<string, string>> | null) => void;
  readonly closePanel: () => void;
  readonly jump: (targetId: string) => void;
  readonly saveCsv: (table: PluginTable) => void;
}

/** Ziel eines Sprungs zu einem Betriebsmittel: Hauptdarstellung, sonst eine elektrische, sonst die erste. */
export function deviceJumpTarget(state: DocumentState, deviceId: string): PageObject | undefined {
  const objects = state.getDeviceObjectIds(deviceId).flatMap((id) => {
    const object = state.pageObjects.get(id);
    return object === undefined ? [] : [object];
  });
  const electrical = new Set(getElectricalObjectIds(state, deviceId));
  return (
    objects.find((o) => o.kind === 'symbol' && o.role === 'main') ??
    objects.find((o) => electrical.has(o.id)) ??
    objects[0]
  );
}

const emptyState: PluginRunnerState = { runs: [], output: [], prompts: [], table: null };
const noSubscribe = () => () => undefined;

export function usePlugins(options: PluginsUiOptions): PluginsUi | null {
  const { adapter } = options;
  const api = 'extensions' in options.api ? (options.api as EcadRendererApiM11) : null;
  const latest = useLatest(options);
  const [panelOpen, setPanelOpen] = useState(false);
  const [lastScriptId, setLastScriptId] = useState<string | null>(null);

  const extensions = api?.extensions ?? null;
  const runner = useMemo(
    () =>
      extensions === null
        ? null
        : createPluginRunner(extensions, {
            getState: () => adapter.state,
            getGeneration: () => adapter.generation,
            execute: (command) => adapter.execute(command),
            getProject: () => latest.current.projectInfo,
            isBusy: () => latest.current.controller?.busy ?? false,
            getSelection: () => latest.current.controller?.getSelectionIds() ?? [],
            listMacros: async () => {
              const result = await extensions.listMacros(undefined);
              return result.ok ? { ok: true, value: result.value.macros } : result;
            },
            getMacro: (id) => extensions.getMacro({ id }),
            describe: (error) => latest.current.describe(error),
          }),
    [extensions, adapter, latest],
  );
  useEffect(() => runner?.connect(), [runner]);
  const state = useSyncExternalStore(
    runner?.subscribe ?? noSubscribe,
    runner?.getState ?? (() => emptyState),
  );

  const [seenTable, setSeenTable] = useState(state.table);
  if (seenTable !== state.table) {
    setSeenTable(state.table);
    if (state.table !== null) setPanelOpen(true);
  }
  useEffect(() => {
    if (state.table !== null) latest.current.onTable();
  }, [state.table, latest]);

  if (runner === null || api === null) return null;

  const start = async (request: PluginStart): Promise<EcadError | null> => {
    // Wer einen Befehl startet, zeichnet nicht mehr: Werkzeug ablegen, sonst wäre das Programm „beschäftigt“.
    latest.current.controller?.setTool('select');
    latest.current.controller?.cancel();
    const failure = await runner.start(request);
    if (failure === null) setPanelOpen(true);
    return failure;
  };

  const jump = (targetId: string): void => {
    const { controller } = latest.current;
    const document = adapter.state;
    if (controller === null || document === null) return;
    const object = document.pageObjects.get(targetId);
    if (object !== undefined) {
      controller.revealObject(object.pageId, object.id, undefined, { marker: true });
      return;
    }
    if (document.pages.has(targetId)) {
      controller.setPage(targetId);
      return;
    }
    const shown = deviceJumpTarget(document, targetId);
    if (shown !== undefined) {
      controller.revealObject(shown.pageId, shown.id, undefined, { marker: true });
    }
  };

  const saveCsv = async (table: PluginTable): Promise<void> => {
    if (!('reports' in api)) return;
    const settings = await api.settings.get();
    const dialect: CsvDialect = settings.ok ? settings.value.csvDialect : 'excelDe';
    const result = await api.reports.exportCsv({
      table: { header: table.columns, rows: table.rows.map((r) => r.cells) },
      dialect: dialect in CsvDialectDefinitions ? dialect : 'excelDe',
      suggestedName: latest.current.projectInfo?.name ?? '',
    });
    if (!result.ok && result.error.code !== 'CANCELLED') latest.current.showError(result.error);
  };

  return {
    api: api.extensions,
    state,
    panelOpen,
    lastScriptId,
    run: (request) => {
      void start(request).then((failure) => {
        if (failure !== null) latest.current.showError(failure);
      });
    },
    runScript: (script) => {
      setLastScriptId(script.id);
      return start({ source: 'script', id: script.id, name: script.name });
    },
    stop: (instanceId) => {
      runner.stop(instanceId);
    },
    answer: (promptId, values) => {
      runner.answer(promptId, values);
    },
    closePanel: () => {
      runner.clear();
      setPanelOpen(false);
    },
    jump,
    saveCsv: (table) => void saveCsv(table),
  };
}
