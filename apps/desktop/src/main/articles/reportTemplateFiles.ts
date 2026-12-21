import { readFile, stat } from 'node:fs/promises';
import { ecadError, err, ok } from '@ecad/core';
import {
  ReportTemplateLimits,
  type EcadResult,
  type Logger,
  type ReportTemplateFile,
  type ReportTemplateImportResponse,
} from '@ecad/core/contracts';
import { validateReportTemplateFile } from '@ecad/reports';
import { writeBytesAtomic } from '../reports/reportFiles';

export interface ReportTemplateFileDialogs {
  pickReportTemplateImportPath(): Promise<string | null>;
  pickReportTemplateExportPath(suggestedFileName: string): Promise<string | null>;
}

export interface ReportTemplateFileSystem {
  fileSize(path: string): Promise<number>;
  readText(path: string): Promise<string>;
  writeBytes(path: string, content: Uint8Array): Promise<void>;
  exists(path: string): Promise<boolean>;
}

export const nodeReportTemplateFileSystem: ReportTemplateFileSystem = {
  fileSize: async (path) => (await stat(path)).size,
  readText: (path) => readFile(path, 'utf8'),
  writeBytes: writeBytesAtomic,
  exists: (path) =>
    stat(path).then(
      () => true,
      () => false,
    ),
};

export const ReportTemplateFileExtension = '.ecadreport.json';
const MaxExportDialogs = 3;

export interface ReportTemplateFiles {
  /** Fehler: CANCELLED, FILE_ACCESS_DENIED, INVALID_TEMPLATE_FILE. */
  importFile(): Promise<EcadResult<ReportTemplateImportResponse>>;
  /** Fehler: CANCELLED, SAVE_FAILED. */
  exportFile(file: ReportTemplateFile, suggestedName: string): Promise<EcadResult<null>>;
}

/** Dateiname mit Endung `.ecadreport.json`; der Vorschlag ist vom Validator geprüft (sonst `template`). */
export function toReportTemplateFileName(suggestedName: string): string {
  const trimmed = suggestedName.trim();
  return `${trimmed.length > 0 ? trimmed : 'template'}${ReportTemplateFileExtension}`;
}

function withTemplateExtension(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(ReportTemplateFileExtension)) return path;
  return `${lower.endsWith('.json') ? path.slice(0, -'.json'.length) : path}${ReportTemplateFileExtension}`;
}

/** Berichtsvorlagen als Datei (ADR 0036), Aufbau wie die Schriftfeld-Vorlagen; Schreiben atomar. */
export function createReportTemplateFiles(deps: {
  readonly dialogs: ReportTemplateFileDialogs;
  readonly fs?: ReportTemplateFileSystem;
  readonly logger: Logger;
}): ReportTemplateFiles {
  const fs = deps.fs ?? nodeReportTemplateFileSystem;
  const invalid = (detail: string): EcadResult<never> =>
    err(ecadError('INVALID_TEMPLATE_FILE', undefined, detail));
  return {
    async importFile() {
      const path = await deps.dialogs.pickReportTemplateImportPath();
      if (path === null) return err(ecadError('CANCELLED'));
      let text: string;
      try {
        if ((await fs.fileSize(path)) > ReportTemplateLimits.maxFileBytes) {
          return invalid('file too large');
        }
        text = await fs.readText(path);
      } catch (cause) {
        deps.logger.warn('report template import: read failed', { cause });
        return err(ecadError('FILE_ACCESS_DENIED', undefined, 'read failed'));
      }
      // Länge nach dem Lesen (die Datei kann zwischen `stat` und Lesen gewachsen sein).
      if (Buffer.byteLength(text, 'utf8') > ReportTemplateLimits.maxFileBytes) {
        return invalid('file too large');
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return invalid('not valid JSON');
      }
      const checked = validateReportTemplateFile(parsed);
      if (!checked.ok) {
        return invalid(checked.error.detail ?? 'invalid template');
      }
      return ok({ file: checked.value.file, warnings: checked.value.warnings });
    },
    async exportFile(file, suggestedName) {
      // Muss die Endung nachträglich ergänzt werden und gibt es das Ziel schon, erscheint der Dialog noch
      // einmal mit dem vollen Namen: Die Überschreib-Rückfrage gilt dann für die richtige Datei.
      let suggestion = toReportTemplateFileName(suggestedName);
      let target: string | null = null;
      for (let attempt = 0; target === null; attempt++) {
        const path = await deps.dialogs.pickReportTemplateExportPath(suggestion);
        if (path === null || attempt >= MaxExportDialogs) return err(ecadError('CANCELLED'));
        const full = withTemplateExtension(path);
        if (full === path || !(await fs.exists(full))) target = full;
        else suggestion = full;
      }
      try {
        await fs.writeBytes(target, new TextEncoder().encode(`${JSON.stringify(file, null, 2)}\n`));
      } catch (cause) {
        deps.logger.warn('report template export failed', { cause });
        return err(ecadError('SAVE_FAILED', undefined, 'write failed'));
      }
      return ok(null);
    },
  };
}
