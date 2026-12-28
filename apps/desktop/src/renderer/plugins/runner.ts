/**
 * Laufende Plugins und Skripte aus Sicht der Oberfläche: starten, Anfragen an den Vermittler geben, Ausgabe,
 * Fehler und Fenster sammeln. Ohne React; die Fenster hängen sich über `subscribe` an.
 */
import {
  PluginLimits,
  type EcadError,
  type EcadExtensionApi,
  type ExtensionIpcEventMap,
  type PluginEndReason,
  type PluginFormField,
  type PluginPermission,
  type PluginTable,
  type Unsubscribe,
} from '@ecad/core/contracts';
import {
  createPluginBroker,
  createRevisionCounter,
  type PluginBrokerHost,
  type PluginResponse,
} from './broker';
import { createResponseGate } from './responseBudget';

export interface PluginRun {
  readonly instanceId: string;
  readonly source: 'plugin' | 'script';
  readonly sourceId: string;
  /** Name des Plugins bzw. Skripts. */
  readonly name: string;
  readonly running: boolean;
}

export type PluginOutput = { readonly id: number; readonly name: string } & (
  | { readonly kind: 'log'; readonly text: string }
  /** Fehlertext der Sandbox (`Name: Meldung (line n)`). */
  | { readonly kind: 'error'; readonly text: string }
  | { readonly kind: 'ended'; readonly reason: PluginEndReason }
  | { readonly kind: 'done' }
);

export type PluginPrompt = {
  readonly id: number;
  readonly instanceId: string;
  readonly name: string;
  readonly source: 'plugin' | 'script';
} & (
  | { readonly kind: 'message'; readonly text: string }
  | {
      readonly kind: 'form';
      readonly title: string;
      readonly fields: readonly PluginFormField[];
    }
);

export interface PluginShownTable {
  readonly name: string;
  readonly table: PluginTable;
}

export interface PluginRunnerState {
  readonly runs: readonly PluginRun[];
  readonly output: readonly PluginOutput[];
  readonly prompts: readonly PluginPrompt[];
  readonly table: PluginShownTable | null;
}

export interface PluginStart {
  readonly source: 'plugin' | 'script';
  readonly id: string;
  readonly name: string;
  /** Befehl des Plugins; Skripte haben keinen. */
  readonly commandId?: string;
}

export type PluginRunnerHost = Omit<PluginBrokerHost, 'showMessage' | 'showTable' | 'askForm'> & {
  /** Wechselt, wenn das Dokument ersetzt wird (anderes Projekt, neu geladen). */
  getGeneration(): number;
};

interface Active {
  readonly start: PluginStart;
  readonly permissions: readonly PluginPermission[];
  /** Dokument beim Start: Nur dieses darf der Befehl sehen und ändern. */
  readonly generation: number;
  pending: number;
  done: boolean;
  /** „Abbrechen“ gedrückt: Wartende Anfragen werden sofort verworfen. */
  cancelled: boolean;
}

const RunId = 1;

export interface PluginRunner {
  readonly subscribe: (listener: () => void) => Unsubscribe;
  readonly getState: () => PluginRunnerState;
  connect(): Unsubscribe;
  start(request: PluginStart): Promise<EcadError | null>;
  stop(instanceId: string): void;
  answer(promptId: number, values: Readonly<Record<string, string>> | null): void;
  clear(): void;
}

export function createPluginRunner(api: EcadExtensionApi, host: PluginRunnerHost): PluginRunner {
  let state: PluginRunnerState = { runs: [], output: [], prompts: [], table: null };
  const listeners = new Set<() => void>();
  const active = new Map<string, Active>();
  const answers = new Map<number, (values: Readonly<Record<string, string>> | null) => void>();
  let nextId = 1;

  const set = (patch: Partial<PluginRunnerState>): void => {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  };
  type NewOutput = PluginOutput extends infer O
    ? O extends PluginOutput
      ? Omit<O, 'id'>
      : never
    : never;
  const print = (entry: NewOutput): void => {
    const next = [...state.output, { ...entry, id: nextId++ }];
    set({ output: next.slice(-PluginLimits.maxLogLines) });
  };
  const setRunning = (instanceId: string, running: boolean): void => {
    set({ runs: state.runs.map((r) => (r.instanceId === instanceId ? { ...r, running } : r)) });
  };

  const prompt = (
    instanceId: string,
    value:
      | { kind: 'message'; text: string }
      | { kind: 'form'; title: string; fields: readonly PluginFormField[] },
  ): Promise<Readonly<Record<string, string>> | null> => {
    const run = active.get(instanceId);
    if (run === undefined) return Promise.resolve(null);
    const id = nextId++;
    return new Promise((resolve) => {
      answers.set(id, resolve);
      const { name, source } = run.start;
      set({ prompts: [...state.prompts, { ...value, id, instanceId, name, source }] });
    });
  };

  const dismiss = (instanceId: string): void => {
    for (const p of state.prompts) {
      if (p.instanceId !== instanceId) continue;
      answers.get(p.id)?.(null);
      answers.delete(p.id);
    }
    set({ prompts: state.prompts.filter((p) => p.instanceId !== instanceId) });
  };

  /** Plugins sind nach ihrem Befehl fertig; Skripte beendet Main selbst. */
  const finishPlugin = (instanceId: string): void => {
    const run = active.get(instanceId);
    if (run?.start.source !== 'plugin' || !run.done || run.pending > 0) return;
    void api.stopPlugin({ instanceId });
  };

  const onMessage = async (event: ExtensionIpcEventMap['plugin:message']): Promise<void> => {
    const { instanceId, message } = event;
    const run = active.get(instanceId);
    if (run === undefined) return;
    switch (message.type) {
      case 'log':
        print({ kind: 'log', name: run.start.name, text: message.text });
        return;
      case 'runDone':
        run.done = true;
        setRunning(instanceId, false);
        print(
          message.error === null
            ? { kind: 'done', name: run.start.name }
            : { kind: 'error', name: run.start.name, text: message.error },
        );
        finishPlugin(instanceId);
        return;
      case 'request': {
        run.pending += 1;
        /** Abgebrochen oder beendet; als Funktion, weil sich das zwischen zwei `await` ändert. */
        const gone = (): boolean => run.cancelled || !active.has(instanceId);
        const respond = async (): Promise<number | null> => {
          // Abgebrochen, während die Anfrage wartete: gar nicht erst rechnen.
          if (gone()) return null;
          const broker = brokerFor(instanceId, run.start.name);
          const answer = await broker.handle(
            { name: run.start.name, permissions: run.permissions },
            message.method,
            message.params,
          );
          // Abgebrochen, während der Anwender ein Fenster offen hatte: nichts mehr senden.
          if (gone()) return null;
          const size = answer.ok ? (answer.size ?? 0) : answer.message.length;
          const result: PluginResponse = answer.ok ? { ok: true, value: answer.value } : answer;
          await api.sendToPlugin({
            instanceId,
            message: { type: 'response', id: message.id, result },
          });
          return size;
        };
        // Fenster warten auf den Anwender und halten niemanden auf; alles andere kommt der Reihe nach.
        if (message.method.startsWith('ui.')) await respond();
        else await gate.run(instanceId, respond);
        run.pending -= 1;
        finishPlugin(instanceId);
        return;
      }
      case 'ready':
        return;
    }
  };

  const revisionOf = createRevisionCounter();
  /** Ein Vorrat für alle Instanzen: Vier Plugins sollen nicht das Vierfache bekommen. */
  const gate = createResponseGate();
  /** Vermittler je Anfrage: Seine Fenster gehören zu dieser Instanz und stehen unter ihrem Namen. */
  const brokerFor = (instanceId: string, name: string) =>
    createPluginBroker(
      {
        ...host,
        // Abgebrochen oder anderes Projekt, während eine Anfrage noch läuft: nichts mehr anfassen.
        getState: () =>
          active.get(instanceId)?.generation === host.getGeneration() ? host.getState() : null,
        showMessage: async (text) => {
          await prompt(instanceId, { kind: 'message', text });
        },
        showTable: (table) => {
          set({ table: { name, table } });
        },
        askForm: (title, fields) => prompt(instanceId, { kind: 'form', title, fields }),
      },
      revisionOf,
    );

  const onEnded = (event: ExtensionIpcEventMap['plugin:ended']): void => {
    const run = active.get(event.instanceId);
    if (run === undefined) return;
    active.delete(event.instanceId);
    dismiss(event.instanceId);
    set({ runs: state.runs.filter((r) => r.instanceId !== event.instanceId) });
    // Regulär beendet ist schon gemeldet; alles andere braucht eine Erklärung.
    if (!run.done || (event.reason !== 'stopped' && event.reason !== 'finished')) {
      print({ kind: 'ended', name: run.start.name, reason: event.reason });
    }
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getState: () => state,
    connect() {
      const offMessage = api.onPluginMessage((event) => void onMessage(event));
      const offEnded = api.onPluginEnded(onEnded);
      return () => {
        offMessage();
        offEnded();
      };
    },
    async start(request) {
      const started = await api.startPlugin({ source: request.source, id: request.id });
      if (!started.ok) return started.error;
      const { instanceId, permissions } = started.value;
      active.set(instanceId, {
        start: request,
        permissions,
        generation: host.getGeneration(),
        pending: 0,
        done: false,
        cancelled: false,
      });
      set({
        runs: [
          ...state.runs,
          {
            instanceId,
            source: request.source,
            sourceId: request.id,
            name: request.name,
            running: true,
          },
        ],
      });
      const sent = await api.sendToPlugin({
        instanceId,
        message: { type: 'run', runId: RunId, commandId: request.commandId ?? 'script' },
      });
      if (!sent.ok) {
        void api.stopPlugin({ instanceId });
        return sent.error;
      }
      return null;
    },
    stop(instanceId) {
      const run = active.get(instanceId);
      if (run !== undefined) run.cancelled = true;
      void api.stopPlugin({ instanceId });
    },
    answer(promptId, values) {
      answers.get(promptId)?.(values);
      answers.delete(promptId);
      set({ prompts: state.prompts.filter((p) => p.id !== promptId) });
    },
    clear() {
      set({ output: [], table: null });
    },
  };
}
