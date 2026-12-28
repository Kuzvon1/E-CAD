/**
 * Vermittler zwischen Sandbox und Programm (ADR 0068, 0069). Alles aus dem Plugin gilt als feindlich: Recht,
 * `params` (nur über core `validatePluginParams`), Zustand, Größe der Antwort. Änderungen laufen als EIN
 * Befehl durch den `DocumentAdapter`, also durch die Freigabesperre – ohne deren Rückfrage.
 */
import {
  checkEditAllowed,
  createPluginEditCommand,
  pluginErrorName,
  queryPluginRecords,
  validatePluginParams,
} from '@ecad/core';
import { builtinLibraries } from '@ecad/symbols';
import {
  PluginLimits,
  PluginMethodPermissions,
  type ChangeSet,
  type Command,
  type DocumentState,
  type EcadError,
  type EcadResult,
  type EntityId,
  type Macro,
  type MacroSummary,
  type PluginErrorName,
  type PluginFormField,
  type PluginMethod,
  type PluginPermission,
  type PluginTable,
} from '@ecad/core/contracts';
import { PluginLabelMarker } from '../../shared/pluginLabel';

const LabelNameLength = 40;
/** Höchstlänge einer Beschriftung im Menüzustand. */
const LabelLength = 100;

/** Beschriftung für „Rückgängig“: unverändert angezeigt und immer unter dem Namen des Plugins. */
export function pluginLabel(pluginName: string, label: string): string {
  return `${PluginLabelMarker}${pluginName.slice(0, LabelNameLength)}: ${label}`.slice(
    0,
    LabelLength,
  );
}

export interface PluginBrokerHost {
  getState(): DocumentState | null;
  execute(command: Command): EcadResult<ChangeSet>;
  getProject(): { readonly name: string; readonly description: string } | null;
  /** Der Anwender zeichnet gerade (Werkzeug aktiv, Ziehen, Vorschau am Cursor). */
  isBusy(): boolean;
  getSelection(): readonly EntityId[];
  listMacros(): Promise<EcadResult<readonly MacroSummary[]>>;
  getMacro(id: string): Promise<EcadResult<Macro>>;
  describe(error: EcadError): string;
  showMessage(text: string): Promise<void>;
  showTable(table: PluginTable): void;
  askForm(
    title: string,
    fields: readonly PluginFormField[],
  ): Promise<Readonly<Record<string, string>> | null>;
}

export type PluginResponse =
  | { readonly ok: true; readonly value: unknown; readonly size?: number }
  | { readonly ok: false; readonly name: PluginErrorName; readonly message: string };

/** Stand des Dokuments für `expectedRevision`: Jeder neue Zustand bekommt eine höhere Zahl. */
export function createRevisionCounter(): (state: DocumentState) => number {
  const seen = new WeakMap<DocumentState, number>();
  let last = 0;
  return (state) => {
    let n = seen.get(state);
    if (n === undefined) {
      n = ++last;
      seen.set(state, n);
    }
    return n;
  };
}

const failure = (name: PluginErrorName, message: string): PluginResponse => ({
  ok: false,
  name,
  message,
});

/** Die Sperre wird vor `execute` im Befehl geprüft: So erscheint für Plugins keine Rückfrage. */
function refuseWhenLocked(command: Command): Command {
  return {
    labelKey: command.labelKey,
    prepare(context) {
      const prepared = command.prepare(context);
      if (!prepared.ok || prepared.value.changes.length === 0) return prepared;
      const allowed = checkEditAllowed(context.state, prepared.value);
      return allowed.ok ? prepared : allowed;
    },
  };
}

export interface PluginCaller {
  readonly name: string;
  readonly permissions: readonly PluginPermission[];
}

export function createPluginBroker(
  host: PluginBrokerHost,
  /** Gemeinsam für alle Instanzen, damit dieselbe Zahl denselben Stand meint. */
  revisionOf: (state: DocumentState) => number = createRevisionCounter(),
) {
  const errorResponse = (error: EcadError): PluginResponse => {
    const operation = error.params?.['operation'];
    const field = error.params?.['field'];
    const detail = [
      host.describe(error),
      typeof operation === 'number' ? `(operation ${String(operation + 1)})` : '',
      typeof field === 'string' ? `(${field})` : '',
    ];
    return failure(pluginErrorName(error), detail.filter(Boolean).join(' '));
  };

  const answer = (value: unknown): PluginResponse => {
    const json = JSON.stringify(value ?? null);
    // Ein Zeichen braucht höchstens drei Bytes: Nur knapp an der Grenze wird wirklich gezählt.
    const size =
      json.length * 3 <= PluginLimits.maxResponseBytes
        ? json.length
        : new TextEncoder().encode(json).length;
    return size > PluginLimits.maxResponseBytes
      ? failure('LimitExceeded', 'response too large; use offset and limit')
      : { ok: true, value: value ?? null, size };
  };

  async function handle(
    caller: PluginCaller,
    method: PluginMethod,
    raw: unknown,
  ): Promise<PluginResponse> {
    if (!Object.hasOwn(PluginMethodPermissions, method)) {
      return failure('InvalidArgument', 'unknown method');
    }
    const permission = PluginMethodPermissions[method];
    if (permission !== null && !caller.permissions.includes(permission)) {
      return failure('PermissionDenied', `${method} requires ${permission}`);
    }
    switch (method) {
      case 'ui.showMessage': {
        const params = validatePluginParams(method, raw);
        if (!params.ok) return errorResponse(params.error);
        await host.showMessage(params.value.text);
        return answer(null);
      }
      case 'ui.showTable': {
        const params = validatePluginParams(method, raw);
        if (!params.ok) return errorResponse(params.error);
        host.showTable(params.value.table);
        return answer(null);
      }
      case 'ui.askForm': {
        const params = validatePluginParams(method, raw);
        if (!params.ok) return errorResponse(params.error);
        return answer(await host.askForm(params.value.title, params.value.fields));
      }
      default:
        break;
    }
    const state = host.getState();
    const project = host.getProject();
    if (state === null || project === null) return failure('NoProject', 'no project is open');
    switch (method) {
      case 'project.get': {
        const params = validatePluginParams(method, raw);
        if (!params.ok) return errorResponse(params.error);
        return answer({ name: project.name, description: project.description });
      }
      case 'document.selection': {
        const params = validatePluginParams(method, raw);
        if (!params.ok) return errorResponse(params.error);
        return answer([...host.getSelection()]);
      }
      case 'document.query': {
        const params = validatePluginParams(method, raw);
        if (!params.ok) return errorResponse(params.error);
        const { kind, offset, limit } = params.value;
        return answer(
          queryPluginRecords(state, kind, { offset, limit, revision: revisionOf(state) }),
        );
      }
      case 'macros.list': {
        const params = validatePluginParams(method, raw);
        if (!params.ok) return errorResponse(params.error);
        const macros = await host.listMacros();
        if (!macros.ok) return errorResponse(macros.error);
        return answer(
          macros.value.map((m) => ({
            id: m.id,
            name: m.name,
            category: m.category,
            valueSets: m.valueSetNames,
          })),
        );
      }
      case 'document.edit':
        return edit(caller, raw);
    }
  }

  async function edit(caller: PluginCaller, raw: unknown): Promise<PluginResponse> {
    const params = validatePluginParams('document.edit', raw);
    if (!params.ok) return errorResponse(params.error);
    const { label, operations, expectedRevision } = params.value;
    const macros = new Map<string, Macro>();
    for (const op of operations) {
      if (op.type !== 'insertMacro' || macros.has(op.macroId)) continue;
      const macro = await host.getMacro(op.macroId);
      if (!macro.ok) return failure('InvalidArgument', host.describe(macro.error));
      macros.set(op.macroId, macro.value);
    }
    // Erst jetzt prüfen: Während des Ladens konnte der Anwender etwas tun.
    const state = host.getState();
    if (state === null) return failure('NoProject', 'no project is open');
    if (host.isBusy()) return failure('Busy', 'the user is drawing');
    if (expectedRevision !== null && expectedRevision !== revisionOf(state)) {
      return failure('Conflict', 'the document has changed');
    }
    const edit = createPluginEditCommand({ label, operations, macros, builtinLibraries });
    const result = host.execute(
      refuseWhenLocked({
        labelKey: pluginLabel(caller.name, label),
        prepare: (context) => edit.command.prepare(context),
      }),
    );
    if (!result.ok) return errorResponse(result.error);
    const after = host.getState();
    return answer({
      revision: after === null ? 0 : revisionOf(after),
      created: edit.created(),
    });
  }

  return { handle };
}
