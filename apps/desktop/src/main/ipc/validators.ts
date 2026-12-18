import { ecadError, err, ok } from '@ecad/core';
import {
  IpcLimits,
  LogLevels,
  ProjectInfoLimits,
  SupportedLanguages,
  type EcadResult,
  type IpcRequestValidators,
  type IpcSendValidators,
  type NewProjectRequest,
  type ProjectInfoPatch,
  type RendererLogRequest,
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
};

export const sendValidators: IpcSendValidators = {
  'log:write': validateLogWrite,
};
