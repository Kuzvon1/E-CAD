import {
  ecadError,
  err,
  ok,
  validateChangeSet,
  validateSymbolLibraryFile,
  validateNetlistFile,
  validateTitleBlockDefinition,
  templateImageRefs,
  validateTitleBlockTemplateFile,
} from '@ecad/core';
import {
  DocumentIpcLimits,
  IpcLimits,
  TitleBlockFormat,
  TitleBlockLimits,
  type ApplyChangesRequest,
  type ChangeSet,
  type DocumentIpcRequestValidators,
  type DocumentIpcSendValidators,
  type EditorMenuState,
  type FlushCompletedRequest,
  type TitleBlockExportRequest,
  type TitleBlockTemplateFile,
  LogLevels,
  ProjectInfoLimits,
  SupportedLanguages,
  type EcadResult,
  type IpcRequestValidators,
  type IpcSendValidators,
  type NewProjectRequest,
  type SymbolIpcRequestValidators,
  type SymbolLibraryExportRequest,
  SymbolLimits,
  type ProjectInfoPatch,
  type RendererLogRequest,
  NetlistExportLimits,
  NetlistLimits,
  type NetlistExportRequest,
  type WiringIpcRequestValidators,
} from '@ecad/core/contracts';

function invalid(detail: string): EcadResult<never> {
  return err(ecadError('VALIDATION_FAILED', undefined, detail));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Liefert den ersten Schlüssel, der nicht erlaubt ist (strikt: keine Zusatzfelder). */
function unknownKey(value: Record<string, unknown>, allowed: readonly string[]): string | null {
  return Object.keys(value).find((key) => !allowed.includes(key)) ?? null;
}

/** Leerer Payload: `undefined` oder `{}`. */
function validateEmpty(payload: unknown): EcadResult<undefined> {
  if (payload === undefined) return ok(undefined);
  if (isPlainObject(payload) && Object.keys(payload).length === 0) return ok(undefined);
  return invalid('expected empty payload');
}

function validateName(value: unknown): EcadResult<string> {
  if (typeof value !== 'string') return invalid('name must be a string');
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > ProjectInfoLimits.nameMaxLength) {
    return invalid(`name length must be 1..${String(ProjectInfoLimits.nameMaxLength)}`);
  }
  return ok(trimmed);
}

function validateNewProject(payload: unknown): EcadResult<NewProjectRequest | undefined> {
  if (payload === undefined) return ok(undefined);
  if (!isPlainObject(payload)) return invalid('expected object');
  const extra = unknownKey(payload, ['name']);
  if (extra !== null) return invalid(`unknown field ${extra}`);
  if (payload['name'] === undefined) return ok({});
  const name = validateName(payload['name']);
  return name.ok ? ok({ name: name.value }) : name;
}

function validateInfoPatch(payload: unknown): EcadResult<ProjectInfoPatch> {
  if (!isPlainObject(payload)) return invalid('expected object');
  const extra = unknownKey(payload, ['name', 'description']);
  if (extra !== null) return invalid(`unknown field ${extra}`);
  let patch: { name?: string; description?: string } = {};
  if (payload['name'] !== undefined) {
    const name = validateName(payload['name']);
    if (!name.ok) return name;
    patch = { ...patch, name: name.value };
  }
  const description = payload['description'];
  if (description !== undefined) {
    if (typeof description !== 'string') return invalid('description must be a string');
    if (description.length > ProjectInfoLimits.descriptionMaxLength) {
      return invalid(`description longer than ${String(ProjectInfoLimits.descriptionMaxLength)}`);
    }
    patch = { ...patch, description };
  }
  return ok(patch);
}

function validateSetAutoConnect(payload: unknown) {
  return typeof payload === 'boolean' ? ok(payload) : invalid('expected boolean');
}

function validateSetLanguage(payload: unknown) {
  if (!isPlainObject(payload)) return invalid('expected object');
  const extra = unknownKey(payload, ['language']);
  if (extra !== null) return invalid(`unknown field ${extra}`);
  const language = payload['language'];
  const supported = SupportedLanguages.find((candidate) => candidate === language);
  if (supported === undefined) return invalid('unsupported language');
  return ok({ language: supported });
}

function validateLogWrite(payload: unknown): EcadResult<RendererLogRequest> {
  if (!isPlainObject(payload)) return invalid('expected object');
  const extra = unknownKey(payload, ['level', 'message', 'context']);
  if (extra !== null) return invalid(`unknown field ${extra}`);
  const level = LogLevels.find((candidate) => candidate === payload['level']);
  if (level === undefined) return invalid('invalid level');
  const message = payload['message'];
  if (typeof message !== 'string' || message.length > IpcLimits.logMessageMaxLength) {
    return invalid('invalid message');
  }
  const context = payload['context'];
  if (context === undefined) return ok({ level, message });
  if (!isPlainObject(context)) return invalid('context must be an object');
  let json: string;
  try {
    json = JSON.stringify(context);
  } catch {
    return invalid('context not serializable');
  }
  if (new TextEncoder().encode(json).length > IpcLimits.logContextMaxBytes) {
    return invalid('context too large');
  }
  return ok({ level, message, context: context });
}

/** Ein Validator je Invoke-Kanal; der Typ erzwingt Vollständigkeit (ADR 0004). */
export const requestValidators: IpcRequestValidators = {
  'project:get-state': validateEmpty,
  'project:new': validateNewProject,
  'project:open': validateEmpty,
  'project:save': validateEmpty,
  'project:save-as': validateEmpty,
  'project:close': validateEmpty,
  'project:update-info': validateInfoPatch,
  'settings:get': validateEmpty,
  'settings:set-language': validateSetLanguage,
  'settings:set-auto-connect': validateSetAutoConnect,
  'settings:set-tour-seen': validateEmpty,
};

export const sendValidators: IpcSendValidators = {
  'log:write': validateLogWrite,
};

// ---------------------------------------------------------------------------
// Kanalgruppe document:* (M1, ADR 0013)
// ---------------------------------------------------------------------------

function validateApplyChanges(payload: unknown): EcadResult<ApplyChangesRequest> {
  if (!isPlainObject(payload)) return invalid('expected object');
  const extra = unknownKey(payload, ['sessionId', 'baseRevision', 'changeSet']);
  if (extra !== null) return invalid(`unknown field ${extra}`);
  const { sessionId, baseRevision, changeSet } = payload;
  if (typeof sessionId !== 'string' || sessionId.length < 1 || sessionId.length > 100) {
    return invalid('invalid sessionId');
  }
  if (typeof baseRevision !== 'number' || !Number.isSafeInteger(baseRevision) || baseRevision < 0) {
    return invalid('invalid baseRevision');
  }
  if (!isPlainObject(changeSet) || unknownKey(changeSet, ['changes']) !== null) {
    return invalid('invalid changeSet');
  }
  if (!Array.isArray(changeSet['changes'])) return invalid('changeSet.changes must be an array');
  let size: number;
  try {
    size = JSON.stringify(changeSet).length;
  } catch {
    return invalid('changeSet not serializable');
  }
  if (size > DocumentIpcLimits.applyChangesMaxBytes) return invalid('changeSet too large');
  const checked = validateChangeSet(changeSet as unknown as ChangeSet);
  if (!checked.ok) return checked;
  return ok({ sessionId, baseRevision, changeSet: changeSet as unknown as ChangeSet });
}

function validateFlushCompleted(payload: unknown): EcadResult<FlushCompletedRequest> {
  if (!isPlainObject(payload)) return invalid('expected object');
  const extra = unknownKey(payload, ['requestId', 'revision']);
  if (extra !== null) return invalid(`unknown field ${extra}`);
  const { requestId, revision } = payload;
  if (typeof requestId !== 'string' || requestId.length < 1 || requestId.length > 100) {
    return invalid('invalid requestId');
  }
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    return invalid('invalid revision');
  }
  return ok({ requestId, revision });
}

/** Prüft eine Vorlagendatei (`*.ecadframe.json`) strukturell; wird auch für den Export verwendet. */
export function validateTitleBlockFile(value: unknown): EcadResult<TitleBlockTemplateFile> {
  if (!isPlainObject(value)) return invalid('expected object');
  const extra = unknownKey(value, ['format', 'formatVersion', 'name', 'definition', 'images']);
  if (extra !== null) return invalid(`unknown field ${extra}`);
  if (value['format'] !== TitleBlockFormat.id) return invalid('unknown format');
  const version = value['formatVersion'];
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    return invalid('invalid formatVersion');
  }
  const name = value['name'];
  if (typeof name !== 'string' || name.length < 1 || name.length > TitleBlockLimits.nameMaxLength) {
    return invalid('invalid name');
  }
  const definition = validateTitleBlockDefinition(value['definition']);
  if (!definition.ok) return definition;
  // Bilder: nur Version 2, je Verweis genau ein Eintrag mit passender Prüfsumme (ADR 0095).
  if (
    value['images'] !== undefined ||
    templateImageRefs(value['definition']).length > 0 ||
    version > TitleBlockFormat.version
  ) {
    const checked = validateTitleBlockTemplateFile(value, { unknownFields: 'reject' });
    if (!checked.ok) return invalid('invalid images');
  }
  return ok(value as unknown as TitleBlockTemplateFile);
}

function validateTitleBlockExport(payload: unknown): EcadResult<TitleBlockExportRequest> {
  if (!isPlainObject(payload)) return invalid('expected object');
  const extra = unknownKey(payload, ['file']);
  if (extra !== null) return invalid(`unknown field ${extra}`);
  const raw = payload['file'];
  // Die Oberfläche schickt nur Verweise; die Bilddaten legt Main beim Export bei (M15).
  if (
    isPlainObject(raw) &&
    raw['images'] === undefined &&
    templateImageRefs(raw['definition']).length > 0
  ) {
    return validateReferencingExport(raw);
  }
  const file = validateTitleBlockFile(raw);
  return file.ok ? ok({ file: file.value }) : file;
}

/** Vorlagendatei mit Bildverweisen ohne Daten: Hülle streng, Inhalt durch core. */
function validateReferencingExport(
  raw: Record<string, unknown>,
): EcadResult<TitleBlockExportRequest> {
  const extra = unknownKey(raw, ['format', 'formatVersion', 'name', 'definition']);
  if (extra !== null) return invalid(`unknown field ${extra}`);
  const { format, formatVersion, name, definition } = raw;
  if (format !== TitleBlockFormat.id) return invalid('invalid format');
  if (
    formatVersion !== TitleBlockFormat.version &&
    formatVersion !== TitleBlockFormat.fileVersion
  ) {
    return invalid('invalid format version');
  }
  if (typeof name !== 'string' || name.length < 1 || name.length > TitleBlockLimits.nameMaxLength) {
    return invalid('invalid name');
  }
  if (JSON.stringify(definition).length > TitleBlockLimits.maxFileBytes) {
    return invalid('file too large');
  }
  const checked = validateTitleBlockDefinition(definition);
  return checked.ok ? ok({ file: raw as unknown as TitleBlockTemplateFile }) : checked;
}

const MenuStateFlagsM13 = [
  'canGoToPreviousPage',
  'canGoToNextPage',
  'canCloseWires',
  'canResetText',
  'canResetAllTexts',
  'canSuggestArticle',
  'canSwapArticle',
] as const;

const MenuStateFlagsM15 = ['hasPage', 'menuTarget'] as const;

function validateMenuState(payload: unknown): EcadResult<EditorMenuState> {
  if (!isPlainObject(payload)) return invalid('expected object');
  const keys = [
    'canUndo',
    'canRedo',
    'undoLabelKey',
    'redoLabelKey',
    'hasSelection',
    'gridVisible',
    'snapEnabled',
    'canPaste',
    'canTransform',
    'hasDeviceSelection',
    'hasWireSelection',
    'wireColorsVisible',
    'canFollowCrossReference',
    'canNavigateBack',
    'canNavigateForward',
    'electricalPage',
    ...MenuStateFlagsM13,
    ...MenuStateFlagsM15,
  ];
  const extra = unknownKey(payload, keys);
  if (extra !== null) return invalid(`unknown field ${extra}`);
  for (const key of ['canUndo', 'canRedo', 'hasSelection', 'gridVisible', 'snapEnabled']) {
    if (typeof payload[key] !== 'boolean') return invalid(`${key} must be boolean`);
  }
  for (const key of ['undoLabelKey', 'redoLabelKey']) {
    const value = payload[key];
    if (value !== null && (typeof value !== 'string' || value.length > 100)) {
      return invalid(`${key} invalid`);
    }
  }
  for (const key of [
    'canPaste',
    'canTransform',
    'hasDeviceSelection',
    'hasWireSelection',
    'wireColorsVisible',
    'canFollowCrossReference',
    'canNavigateBack',
    'canNavigateForward',
    'electricalPage',
    ...MenuStateFlagsM13,
    ...MenuStateFlagsM15,
  ]) {
    const value = payload[key];
    if (value !== undefined && typeof value !== 'boolean') return invalid(`${key} must be boolean`);
  }
  return ok(payload as unknown as EditorMenuState);
}

export const documentRequestValidators: DocumentIpcRequestValidators = {
  'document:get-snapshot': validateEmpty,
  'document:apply-changes': validateApplyChanges,
  'document:flush-completed': validateFlushCompleted,
  'project:new-from-template': validateNewProject,
  'title-block:import': validateEmpty,
  'title-block:export': validateTitleBlockExport,
};

export const documentSendValidators: DocumentIpcSendValidators = {
  'editor:menu-state': validateMenuState,
};

// ---------------------------------------------------------------------------
// Kanalgruppe symbol-library:* (M2, ADR 0014)
// ---------------------------------------------------------------------------

function validateSymbolLibraryExport(payload: unknown): EcadResult<SymbolLibraryExportRequest> {
  if (!isPlainObject(payload)) return invalid('expected object');
  const extra = unknownKey(payload, ['file']);
  if (extra !== null) return invalid(`unknown field ${extra}`);
  const file = payload['file'];
  let size: number;
  try {
    size = new TextEncoder().encode(JSON.stringify(file)).length;
  } catch {
    return invalid('file not serializable');
  }
  if (size > SymbolLimits.libraryFileMaxBytes) return invalid('file too large');
  // Bibliotheksinhalt prüft core; Fehlercode INVALID_SYMBOL_LIBRARY bleibt erhalten.
  const checked = validateSymbolLibraryFile(file);
  return checked.ok ? ok({ file: checked.value }) : checked;
}

export const symbolRequestValidators: SymbolIpcRequestValidators = {
  'symbol-library:import': validateEmpty,
  'symbol-library:export': validateSymbolLibraryExport,
};

// ---------------------------------------------------------------------------
// Kanalgruppe netlist:* (M3, ADR 0020)
// ---------------------------------------------------------------------------

const suggestedNamePattern = new RegExp(NetlistExportLimits.suggestedNamePattern, 'u');

/** Ersatzname, wenn der Vorschlag des Renderers nicht dem Muster entspricht. */
export const NetlistFallbackName = 'netlist';

function validateNetlistExport(payload: unknown): EcadResult<NetlistExportRequest> {
  if (!isPlainObject(payload)) return invalid('expected object');
  const extra = unknownKey(payload, ['file', 'suggestedName']);
  if (extra !== null) return invalid(`unknown field ${extra}`);
  const suggested = payload['suggestedName'];
  if (typeof suggested !== 'string') return invalid('suggestedName must be a string');
  let size: number;
  try {
    size = new TextEncoder().encode(JSON.stringify(payload['file'])).length;
  } catch {
    return invalid('file not serializable');
  }
  if (size > NetlistLimits.fileMaxBytes) return invalid('file too large');
  // Inhalt prüft core (Format-ID, Version, Struktur, Limits).
  const checked = validateNetlistFile(payload['file']);
  if (!checked.ok) return checked;
  const name = suggestedNamePattern.test(suggested) ? suggested : NetlistFallbackName;
  return ok({ file: checked.value, suggestedName: name });
}

export const wiringRequestValidators: WiringIpcRequestValidators = {
  'netlist:export': validateNetlistExport,
};
