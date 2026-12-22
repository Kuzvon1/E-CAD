import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  PlcExchangeLimits,
  type EcadResult,
  type Logger,
  type PlcAmlReadOutcome,
  type PlcExportRequest,
  type PlcImportResponse,
  type PlcReadOutcome,
} from '@ecad/core/contracts';
import { writePlcAml, writePlcApc, writePlcCsv } from '@ecad/io';
import { writeBytesAtomic } from '../reports/reportFiles';
import type { MainIoClient } from '../worker/client';

/** Dialoge des SPS-Austauschs (Pfade bleiben in Main, ADR 0042). */
export interface PlcFileDialogs {
  pickPlcExportPath(suggestedFileName: string, format: 'csv' | 'aml'): Promise<string | null>;
  pickPlcImportPath(): Promise<string | null>;
}

export interface PlcFileSystem {
  fileSize(path: string): Promise<number>;
  readBytes(path: string): Promise<Uint8Array>;
  writeBytes(path: string, content: Uint8Array): Promise<void>;
  exists(path: string): Promise<boolean>;
}

export const nodePlcFileSystem: PlcFileSystem = {
  fileSize: async (path) => (await stat(path)).size,
  readBytes: async (path) => new Uint8Array(await readFile(path)),
  writeBytes: writeBytesAtomic,
  exists: (path) =>
    stat(path).then(
      () => true,
      () => false,
    ),
};

const MaxExportDialogs = 3;

export interface PlcFiles {
  /** Fehler: CANCELLED, VALIDATION_FAILED, SAVE_FAILED. */
  exportFile(request: PlcExportRequest): Promise<EcadResult<null>>;
  /**
   * Fehler: CANCELLED, FILE_ACCESS_DENIED, INTERNAL (`workerFailed`). Fehlerhafter Inhalt steht in
   * `outcome.problems`.
   */
  importFile(): Promise<EcadResult<PlcImportResponse>>;
}

const withExtension = (path: string, extension: 'csv' | 'aml'): string =>
  path.toLowerCase().endsWith(`.${extension}`) ? path : `${path}.${extension}`;

/** Nach der Endung; unbekannte Endungen: XML beginnt (nach BOM und Leerraum) mit `<`. */
function formatOf(path: string, bytes: Uint8Array): 'csv' | 'aml' {
  const lower = path.toLowerCase();
  if (lower.endsWith('.aml')) return 'aml';
  if (lower.endsWith('.csv')) return 'csv';
  const head = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart();
  return head.startsWith('<') ? 'aml' : 'csv';
}

export function createPlcFiles(deps: {
  readonly dialogs: PlcFileDialogs;
  readonly appVersion: string;
  readonly fs?: PlcFileSystem;
  /** Gelesen wird im Worker (ADR 0055). */
  readonly io: MainIoClient;
  /** Schreibzeitpunkt der AML-Datei (ISO 8601). */
  readonly now?: () => string;
  readonly logger: Logger;
}): PlcFiles {
  const fs = deps.fs ?? nodePlcFileSystem;
  const now = deps.now ?? (() => new Date().toISOString());

  /**
   * Muss die Endung nachträglich ergänzt werden und gibt es das Ziel schon, erscheint der Dialog noch einmal
   * mit dem vollen Namen: Die Überschreib-Rückfrage gilt dann für die richtige Datei (Review M6 N8).
   */
  const pickTarget = async (name: string, format: 'csv' | 'aml'): Promise<string | null> => {
    let suggestion = name;
    for (let attempt = 0; attempt < MaxExportDialogs; attempt++) {
      const path = await deps.dialogs.pickPlcExportPath(suggestion, format);
      if (path === null) return null;
      const full = withExtension(path, format);
      if (full === path || !(await fs.exists(full))) return full;
      suggestion = full;
    }
    return null;
  };

  return {
    async exportFile(request) {
      const trimmed = request.suggestedName.trim();
      // Beide AutomationML-Profile haben die Endung `.aml`.
      const extension = request.format === 'csv' ? 'csv' : 'aml';
      const target = await pickTarget(
        `${trimmed.length > 0 ? trimmed : 'plc'}.${extension}`,
        extension,
      );
      if (target === null) return err(ecadError('CANCELLED'));
      const header = (): { fileName: string; appVersion: string; writtenAt: string } => ({
        fileName: basename(target),
        appVersion: deps.appVersion,
        writtenAt: now(),
      });
      const bytes =
        request.format === 'aml'
          ? writePlcAml(request.model, header())
          : request.format === 'arApc'
            ? writePlcApc(request.model, header())
            : writePlcCsv(request.model, {
                dialect: request.dialect,
                language: request.language,
                addressStyle: request.addressStyle,
                info: request.info,
              });
      if (!bytes.ok) return bytes;
      try {
        await fs.writeBytes(target, bytes.value);
      } catch (cause) {
        deps.logger.warn('plc export failed', { format: request.format, cause });
        return err(ecadError('SAVE_FAILED', undefined, 'write failed'));
      }
      return ok(null);
    },

    async importFile() {
      const path = await deps.dialogs.pickPlcImportPath();
      if (path === null) return err(ecadError('CANCELLED'));
      const fileName = basename(path);
      const limit = PlcExchangeLimits.maxFileBytes;
      const tooLarge = (): EcadResult<PlcImportResponse> =>
        ok({
          fileName,
          format: fileName.toLowerCase().endsWith('.aml') ? 'aml' : 'csv',
          outcome: {
            ok: false,
            problems: [{ row: null, code: 'fileTooLarge', params: { limit } }],
          },
        });
      let bytes: Uint8Array;
      try {
        if ((await fs.fileSize(path)) > limit) return tooLarge();
        bytes = await fs.readBytes(path);
      } catch (cause) {
        deps.logger.warn('plc import: read failed', { cause });
        return err(ecadError('FILE_ACCESS_DENIED', undefined, 'read failed'));
      }
      // Länge nach dem Lesen (die Datei kann zwischen `stat` und Lesen gewachsen sein).
      if (bytes.length > limit) return tooLarge();
      const format = formatOf(path, bytes);
      const read = await deps.io.run('readPlc', { bytes, format });
      if (!read.ok) return read;
      // Die Form des Ergebnisses folgt dem Format der Anfrage (Contract `readPlc`).
      return ok(
        format === 'aml'
          ? { fileName, format, outcome: read.value as PlcAmlReadOutcome }
          : { fileName, format, outcome: read.value as PlcReadOutcome },
      );
    },
  };
}
