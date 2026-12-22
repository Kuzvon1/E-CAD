import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  DxfImportLimits,
  TabularImportLimits,
  type DxfImportResponse,
  type EcadResult,
  type ExchangeIpcRequest,
  type LabelImportResponse,
  type Logger,
} from '@ecad/core/contracts';
import { writeBytesAtomic } from '../reports/reportFiles';
import type { MainIoClient } from '../worker/client';
import { pathExists, pickSaveTarget } from './saveTarget';

export interface FileExchangeDialogs {
  pickXlsxPath(suggestedFileName: string): Promise<string | null>;
  pickDxfImportPath(): Promise<string | null>;
  pickLabelsExportPath(suggestedFileName: string): Promise<string | null>;
  pickLabelsImportPath(): Promise<string | null>;
}

export interface FileExchangeSystem {
  readonly exists: (path: string) => Promise<boolean>;
  readonly fileSize: (path: string) => Promise<number>;
  readonly readBytes: (path: string) => Promise<Uint8Array>;
  readonly writeBytes: (path: string, content: Uint8Array) => Promise<void>;
}

export const nodeFileExchangeSystem: FileExchangeSystem = {
  exists: pathExists,
  fileSize: async (path) => (await stat(path)).size,
  readBytes: async (path) => new Uint8Array(await readFile(path)),
  writeBytes: writeBytesAtomic,
};

export interface FileExchange {
  exportXlsx(request: ExchangeIpcRequest<'report:export-xlsx'>): Promise<EcadResult<null>>;
  exportLabels(request: ExchangeIpcRequest<'labels:export'>): Promise<EcadResult<null>>;
  /** Fehler: CANCELLED, FILE_ACCESS_DENIED, VALIDATION_FAILED (`dxf…`), INTERNAL (`workerFailed`). */
  importDxf(): Promise<EcadResult<DxfImportResponse>>;
  /** Fehlerhafter Inhalt steht in `outcome.problems`. */
  importLabels(): Promise<EcadResult<LabelImportResponse>>;
}

/** Excel, Beschriftungen und DXF-Lesen: Dialog und Datei in Main, das Format im Worker. */
export function createFileExchange(deps: {
  readonly dialogs: FileExchangeDialogs;
  readonly io: MainIoClient;
  readonly fs?: FileExchangeSystem;
  readonly logger: Logger;
}): FileExchange {
  const fs = deps.fs ?? nodeFileExchangeSystem;

  const save = async (
    bytes: Uint8Array,
    pick: (suggestion: string) => Promise<string | null>,
    suggestedName: string,
    reason: string,
  ): Promise<EcadResult<null>> => {
    const path = await pickSaveTarget(pick, fs.exists, suggestedName, 'xlsx');
    if (path === null) return err(ecadError('CANCELLED'));
    try {
      await fs.writeBytes(path, bytes);
    } catch (cause) {
      deps.logger.warn('xlsx export failed', { cause });
      return err(ecadError('SAVE_FAILED', { reason }, 'write failed'));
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
    async exportXlsx(request) {
      // Empfang und Prüfung eines großen Blatts und das Übergeben an den Worker nicht in einem Stück.
      await new Promise<void>((resolve) => setImmediate(resolve));
      const written = await deps.io.run('writeXlsx', { sheets: [request.sheet] });
      if (!written.ok) return written;
      return save(
        written.value,
        (s) => deps.dialogs.pickXlsxPath(s),
        request.suggestedName,
        'reportWrite',
      );
    },

    async exportLabels(request) {
      const written = await deps.io.run('writeLabels', {
        model: request.model,
        language: request.language,
      });
      if (!written.ok) return written;
      // Der Schreiber prüft die Gesamtgröße nicht: eine nicht wieder lesbare Mappe wird nicht angeboten.
      if (written.value.length > TabularImportLimits.maxFileBytes) {
        return err(
          ecadError('VALIDATION_FAILED', { reason: 'labelsTooLarge' }, 'workbook too large'),
        );
      }
      return save(
        written.value,
        (s) => deps.dialogs.pickLabelsExportPath(s),
        request.suggestedName,
        'exportWrite',
      );
    },

    async importDxf() {
      const path = await deps.dialogs.pickDxfImportPath();
      if (path === null) return err(ecadError('CANCELLED'));
      const bytes = await read(path, DxfImportLimits.maxFileBytes);
      if (!bytes.ok) return bytes;
      if (bytes.value === null) {
        return err(ecadError('VALIDATION_FAILED', { reason: 'dxfTooLarge' }, 'file too large'));
      }
      const drawing = await deps.io.run('readDxf', { bytes: bytes.value });
      return drawing.ok ? ok({ fileName: basename(path), drawing: drawing.value }) : drawing;
    },

    async importLabels() {
      const path = await deps.dialogs.pickLabelsImportPath();
      if (path === null) return err(ecadError('CANCELLED'));
      const fileName = basename(path);
      const limit = TabularImportLimits.maxFileBytes;
      const bytes = await read(path, limit);
      if (!bytes.ok) return bytes;
      if (bytes.value === null) {
        return ok({
          fileName,
          outcome: {
            ok: false,
            problems: [{ code: 'fileTooLarge', sheet: null, row: null, params: { limit } }],
          },
        });
      }
      const outcome = await deps.io.run('readLabels', { bytes: bytes.value });
      return outcome.ok ? ok({ fileName, outcome: outcome.value }) : outcome;
    },
  };
}
