import type { EcadError, PlcApcProblemCode, PlcImportProblem, PlcReadOutcome } from '@ecad/core';
import { PlcExchangeLimits } from '@ecad/core';

/**
 * Alle `PlcImportProblem.code` der beiden Leser (Fehler und Warnungen), für die Texte
 * `plc.import.problems.<code>` in der Oberfläche. Die `csv*`/`xml*`-nahen Codes stammen aus den
 * vorhandenen Lesern (`parseCsvFile`, Tokenizer).
 */
export const PlcImportProblemCodes = [
  // beide Formate
  'fileTooLarge',
  'unreadable',
  'invalidModel',
  'invalidValue',
  'duplicateChannel',
  'duplicateTerminal',
  'contradictoryStation',
  'contradictoryModule',
  // CSV
  'utf16',
  'binaryContent',
  'unterminatedQuote',
  'tooManyColumns',
  'tooManyRows',
  'emptyFile',
  'missingColumn',
  'duplicateColumn',
  'unknownColumn',
  'decodedAsWindows1252',
  'charactersLost',
  'terminalsReadAsNumber',
  'unknownSignalType',
  'invalidAddress',
  'addressMismatch',
  'invalidDesignation',
  'missingValue',
  // AutomationML
  'notUtf8',
  'xmlSyntax',
  'xmlDoctype',
  'xmlEntity',
  'xmlEncoding',
  'xmlTooDeep',
  'notCaex',
  'unsupportedVersion',
  'foreignLibrary',
  'missingAttribute',
  'unknownElement',
  'unknownAttribute',
] as const;
export type PlcImportProblemCode = (typeof PlcImportProblemCodes)[number];

/** Sammelt Fehler und Warnungen; die Fehlerliste endet bei `maxProblems`. */
export class Problems {
  readonly errors: PlcImportProblem[] = [];
  readonly warnings: PlcImportProblem[] = [];

  error(
    row: number | null,
    code: PlcImportProblemCode | PlcApcProblemCode,
    params: PlcImportProblem['params'] = {},
  ) {
    if (this.errors.length < PlcExchangeLimits.maxProblems) {
      this.errors.push({ row, code, params });
    }
  }

  warn(
    row: number | null,
    code: PlcImportProblemCode | PlcApcProblemCode,
    params: PlcImportProblem['params'] = {},
  ) {
    if (this.warnings.length < PlcExchangeLimits.maxProblems) {
      this.warnings.push({ row, code, params });
    }
  }

  get failed(): boolean {
    return this.errors.length > 0;
  }
}

export function fileProblem(
  code: PlcImportProblemCode,
  params: PlcImportProblem['params'] = {},
): PlcReadOutcome {
  return { ok: false, problems: [{ row: null, code, params }] };
}

/** `VALIDATION_FAILED` eines vorhandenen Lesers bzw. der Modellprüfung als Datei-Problem. */
export function problemFromError(error: EcadError, fallback: PlcImportProblemCode): PlcReadOutcome {
  const params = error.params ?? {};
  const reason = String(params['reason'] ?? '');
  const known = (PlcImportProblemCodes as readonly string[]).includes(reason);
  const clean: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === 'string' || typeof v === 'number') clean[k] = v;
  }
  return fileProblem(
    fallback === 'invalidModel' || !known ? fallback : (reason as PlcImportProblemCode),
    clean,
  );
}
