import { ecadError, err, ok, validatePlcApc, validatePlcExchange } from '@ecad/core';
import {
  CsvDialects,
  PlcAddressStyles,
  PlcLimits,
  ReportExportLimits,
  SupportedLanguages,
  type EcadResult,
  type PlcExchangeInfoMap,
  type PlcExportRequest,
  type PlcIpcRequestValidators,
} from '@ecad/core/contracts';

/**
 * Kanalgruppe `plc:*` (M7, ADR 0042). Strikt wie alle Kanäle: unbekannte Felder werden abgelehnt; das
 * Austauschmodell prüft core `validatePlcExchange` (Form, Grenzen, eindeutige Namen), das Modell nach AR APC
 * (M9, ADR 0057) core `validatePlcApc`.
 */

const AmlKeys = ['model', 'suggestedName', 'format'] as const;
const CsvKeys = [...AmlKeys, 'dialect', 'language', 'addressStyle', 'info'] as const;
const InfoKeys = ['fieldDevices', 'path'] as const;
const MaxInfoEntries = PlcLimits.maxModules * PlcLimits.maxChannelsPerModule;
/** Nur zur Information in der CSV: je Zelle begrenzt wie jede Textzelle. */
const MaxInfoText = 10_000;
const SuggestedNameRe = new RegExp(ReportExportLimits.suggestedNamePattern);

function invalid(detail: string): EcadResult<never> {
  return err(ecadError('VALIDATION_FAILED', undefined, detail));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function isInfoText(value: unknown): boolean {
  return typeof value === 'string' && value.length <= MaxInfoText;
}

function infoProblem(info: unknown): string | null {
  if (!isPlainObject(info)) return 'info: expected object';
  const entries = Object.values(info);
  if (entries.length > MaxInfoEntries) return 'info: too many entries';
  for (const entry of entries) {
    if (
      !isPlainObject(entry) ||
      Object.keys(entry).some((key) => !(InfoKeys as readonly string[]).includes(key)) ||
      !InfoKeys.every((key) => isInfoText(entry[key]))
    ) {
      return 'info: invalid entry';
    }
  }
  return null;
}

export function validatePlcExport(payload: unknown): EcadResult<PlcExportRequest> {
  if (!isPlainObject(payload)) return invalid('request: expected object');
  const format = payload['format'];
  if (format !== 'aml' && format !== 'arApc' && format !== 'csv') return invalid('format: unknown');
  const allowed: readonly string[] = format === 'csv' ? CsvKeys : AmlKeys;
  const extra = Object.keys(payload).find((key) => !allowed.includes(key));
  if (extra !== undefined) return invalid(`request: unknown field ${extra}`);
  const name = payload['suggestedName'];
  if (typeof name !== 'string') return invalid('suggestedName: expected string');
  const suggestedName = SuggestedNameRe.test(name) ? name : 'plc';
  if (format === 'arApc') {
    const apc = validatePlcApc(payload['model']);
    return apc.ok ? ok({ format, model: apc.value, suggestedName }) : apc;
  }
  const model = validatePlcExchange(payload['model']);
  if (!model.ok) return model;
  if (format === 'aml') return ok({ format, model: model.value, suggestedName });
  const { dialect, language, addressStyle, info } = payload;
  if (!oneOf(dialect, CsvDialects)) return invalid('dialect: unknown');
  if (!oneOf(language, SupportedLanguages)) return invalid('language: unknown');
  if (!oneOf(addressStyle, PlcAddressStyles)) return invalid('addressStyle: unknown');
  const problem = infoProblem(info);
  if (problem !== null) return invalid(problem);
  return ok({
    format,
    model: model.value,
    suggestedName,
    dialect,
    language,
    addressStyle,
    info: info as PlcExchangeInfoMap,
  });
}

/** `plc:import` hat keinen Payload: `undefined` oder `{}`. Den Pfad wählt nur der Dialog in Main. */
export function validatePlcImport(payload: unknown): EcadResult<undefined> {
  if (payload === undefined) return ok(undefined);
  if (isPlainObject(payload) && Object.keys(payload).length === 0) return ok(undefined);
  return invalid('expected empty payload');
}

export const plcRequestValidators: PlcIpcRequestValidators = {
  'plc:export': validatePlcExport,
  'plc:import': validatePlcImport,
};
