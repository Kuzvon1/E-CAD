/**
 * Regeldatei und Übersetzungen (M10): Dialog, Pfad und Datei in Main, Excel und CSV im Worker. Importdateien sind
 * nicht vertrauenswürdig; der Renderer bekommt nur den Dateinamen.
 */
import { basename } from 'node:path';
import { ecadError, err, ok, serializeRuleFile, validateRuleFile } from '@ecad/core';
import {
  RuleFileFormat,
  TabularImportLimits,
  type CsvDialect,
  type EcadResult,
  type IoWorkerClient,
  type Logger,
  type QualityIpcInvokeMap,
  type QualityIpcRequest,
} from '@ecad/core/contracts';
import { nodeFileExchangeSystem, type FileExchangeSystem } from '../exchange/fileExchange';
import { pickSaveTarget } from '../exchange/saveTarget';

export interface QualityFileDialogs {
  pickTranslationExportPath(
    suggestedFileName: string,
    format: 'csv' | 'xlsx',
  ): Promise<string | null>;
  pickTranslationImportPath(): Promise<string | null>;
  pickRulesExportPath(suggestedFileName: string): Promise<string | null>;
  pickRulesImportPath(): Promise<string | null>;
}

export interface QualityFiles {
  exportTranslations(request: QualityIpcRequest<'translation:export'>): Promise<EcadResult<null>>;
  /** Fehlerhafter Inhalt steht in `outcome.problems`. */
  importTranslations(): Promise<EcadResult<QualityIpcInvokeMap['translation:import']['response']>>;
  exportRules(request: QualityIpcRequest<'rules:export'>): Promise<EcadResult<null>>;
  /** Fehler: CANCELLED, FILE_ACCESS_DENIED, VALIDATION_FAILED (`ruleFile…`). */
  importRules(): Promise<EcadResult<QualityIpcInvokeMap['rules:import']['response']>>;
}

/** Mehr Warnungen nützen niemandem; eine Datei kann sehr viele unbekannte Felder enthalten. */
const MaxWarnings = 100;
const MaxWarningLength = 200;

const invalid = (reason: string, detail: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, detail));

export function createQualityFiles(deps: {
  readonly dialogs: QualityFileDialogs;
  readonly io: IoWorkerClient;
  readonly csvDialect: () => CsvDialect;
  readonly fs?: FileExchangeSystem;
  readonly logger: Logger;
}): QualityFiles {
  const fs = deps.fs ?? nodeFileExchangeSystem;

  const save = async (
    bytes: Uint8Array,
    pick: (suggestion: string) => Promise<string | null>,
    suggestedName: string,
    extension: string,
  ): Promise<EcadResult<null>> => {
    const path = await pickSaveTarget(pick, fs.exists, suggestedName, extension);
    if (path === null) return err(ecadError('CANCELLED'));
    try {
      await fs.writeBytes(path, bytes);
    } catch (cause) {
      deps.logger.warn('export failed', { cause });
      return err(ecadError('SAVE_FAILED', { reason: 'exportWrite' }, 'write failed'));
    }
    return ok(null);
  };

  /** `null` = größer als `limit` (vor und nach dem Lesen geprüft, die Datei kann wachsen). */
  const read = async (path: string, limit: number): Promise<EcadResult<Uint8Array | null>> => {
    try {
      if ((await fs.fileSize(path)) > limit) return ok(null);
      const bytes = await fs.readBytes(path);
      return ok(bytes.length > limit ? null : bytes);
    } catch (cause) {
      deps.logger.warn('import: read failed', { cause });
      return err(ecadError('FILE_ACCESS_DENIED', undefined, 'read failed'));
    }
  };

  return {
    async exportTranslations({ table, format, language, suggestedName }) {
      const written = await deps.io.run('writeTranslations', {
        table,
        format,
        language,
        dialect: deps.csvDialect(),
      });
      if (!written.ok) return written;
      // Eine Datei, die sich nicht wieder einlesen lässt, wird nicht angeboten.
      if (written.value.length > TabularImportLimits.maxFileBytes) {
        return invalid('translationsTooLarge', 'translation file too large');
      }
      return save(
        written.value,
        (s) => deps.dialogs.pickTranslationExportPath(s, format),
        suggestedName,
        format,
      );
    },

    async importTranslations() {
      const path = await deps.dialogs.pickTranslationImportPath();
      if (path === null) return err(ecadError('CANCELLED'));
      const fileName = basename(path);
      const bytes = await read(path, TabularImportLimits.maxFileBytes);
      if (!bytes.ok) return bytes;
      if (bytes.value === null) {
        return ok({
          fileName,
          outcome: {
            ok: false,
            problems: [{ code: 'unreadable', row: null, params: { reason: 'fileTooLarge' } }],
          },
        });
      }
      const outcome = await deps.io.run('readTranslations', { bytes: bytes.value });
      return outcome.ok ? ok({ fileName, outcome: outcome.value }) : outcome;
    },

    async exportRules({ file, suggestedName }) {
      const text = serializeRuleFile(file.settings, file.customRules);
      const bytes = new TextEncoder().encode(text);
      if (bytes.length > RuleFileFormat.maxFileBytes) {
        return invalid('ruleFileTooLarge', 'rule file too large');
      }
      return save(
        bytes,
        (s) => deps.dialogs.pickRulesExportPath(s),
        suggestedName,
        RuleFileFormat.fileExtension,
      );
    },

    async importRules() {
      const path = await deps.dialogs.pickRulesImportPath();
      if (path === null) return err(ecadError('CANCELLED'));
      const bytes = await read(path, RuleFileFormat.maxFileBytes);
      if (!bytes.ok) return bytes;
      if (bytes.value === null) return invalid('ruleFileTooLarge', 'file too large');
      let raw: unknown;
      try {
        // Der Decoder entfernt eine Bytereihenfolge-Marke selbst.
        raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.value));
      } catch {
        return invalid('ruleFileUnreadable', 'not valid JSON');
      }
      let checked: ReturnType<typeof validateRuleFile>;
      try {
        checked = validateRuleFile(raw);
      } catch {
        return invalid('ruleFileUnreadable', 'file cannot be checked');
      }
      if (!checked.ok) return checked;
      return ok({
        fileName: basename(path),
        file: checked.value.file,
        warnings: checked.value.warnings
          .slice(0, MaxWarnings)
          .map((w) => w.slice(0, MaxWarningLength)),
      });
    },
  };
}
