import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { ecadError, err, ok, validateSymbolLibraryFile } from '@ecad/core';
import {
  SymbolLibraryFormat,
  SymbolLimits,
  type EcadResult,
  type Logger,
  type SymbolLibraryFile,
} from '@ecad/core/contracts';

/** Dateidialoge für Symbolbibliotheken (Pfade bleiben in Main, ADR 0013/0014). */
export interface SymbolLibraryFileDialogs {
  pickSymbolLibraryImportPath(): Promise<string | null>;
  pickSymbolLibraryExportPath(suggestedFileName: string): Promise<string | null>;
}

/** Dateizugriff (in Tests ersetzbar). */
export interface SymbolLibraryFileSystem {
  fileSize(path: string): Promise<number>;
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
}

export const nodeSymbolLibraryFileSystem: SymbolLibraryFileSystem = {
  fileSize: async (path) => (await stat(path)).size,
  readText: (path) => readFile(path, 'utf8'),
  writeText: writeTextAtomic,
};

/** Schreibt in eine Temp-Datei im Zielordner und benennt sie um: ein Abbruch lässt das Ziel intakt. */
export async function writeTextAtomic(path: string, content: string): Promise<void> {
  const temp = join(dirname(path), `.${basename(path)}.${String(process.pid)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temp, content, 'utf8');
    await rename(temp, path);
  } catch (cause) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw cause;
  }
}

export interface SymbolLibraryFiles {
  /** Dialog → Größe prüfen → lesen → prüfen. `CANCELLED`, `FILE_ACCESS_DENIED`, `INVALID_SYMBOL_LIBRARY`. */
  importFile(): Promise<EcadResult<SymbolLibraryFile>>;
  /** Erneute Prüfung → Dialog → schreiben. `CANCELLED`, `INVALID_SYMBOL_LIBRARY`, `SAVE_FAILED`. */
  exportFile(file: SymbolLibraryFile): Promise<EcadResult<null>>;
}

const fileExtension = `.${SymbolLibraryFormat.fileExtension}`;

/** Dateiname ohne unzulässige Zeichen, mit Endung `.ecadlib.json`. */
export function toSymbolLibraryFileName(libraryId: string): string {
  // eslint-disable-next-line no-control-regex -- Steuerzeichen sind in Dateinamen ungültig
  const cleaned = libraryId.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim();
  return `${cleaned.length > 0 ? cleaned : 'library'}${fileExtension}`;
}

export function createSymbolLibraryFiles(deps: {
  readonly dialogs: SymbolLibraryFileDialogs;
  readonly fs?: SymbolLibraryFileSystem;
  readonly logger: Logger;
}): SymbolLibraryFiles {
  const fs = deps.fs ?? nodeSymbolLibraryFileSystem;
  const invalid = (reason: string): EcadResult<never> =>
    err(ecadError('INVALID_SYMBOL_LIBRARY', { reason }, reason));
  return {
    async importFile() {
      const path = await deps.dialogs.pickSymbolLibraryImportPath();
      if (path === null) return err(ecadError('CANCELLED'));
      let text: string;
      try {
        // Größe VOR dem Lesen prüfen (Speicherschutz).
        if ((await fs.fileSize(path)) > SymbolLimits.libraryFileMaxBytes) {
          return invalid('fileTooLarge');
        }
        text = await fs.readText(path);
      } catch (cause) {
        deps.logger.warn('symbol library import: read failed', { cause });
        return err(ecadError('FILE_ACCESS_DENIED', undefined, 'read failed'));
      }
      let parsed: unknown;
      try {
        // UTF-8-BOM (Windows-Editoren) vor dem Parsen entfernen
        parsed = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
      } catch {
        return invalid('notJson');
      }
      // Ladetoleranz (ADR 0023): unbekannte Felder aus neueren Versionen entfernen und protokollieren.
      // Der IPC-Contract hat (noch) kein Warnfeld; die Warnliste geht deshalb nur ins Log.
      const checked = validateSymbolLibraryFile(parsed, { unknownFields: 'strip' });
      if (!checked.ok) return checked;
      if (checked.value.strippedFields.length > 0) {
        deps.logger.warn('symbol library import: unknown fields ignored', {
          fields: checked.value.strippedFields,
        });
      }
      return ok(checked.value.value);
    },
    async exportFile(file) {
      const checked = validateSymbolLibraryFile(file);
      if (!checked.ok) return checked;
      const path = await deps.dialogs.pickSymbolLibraryExportPath(
        toSymbolLibraryFileName(checked.value.libraryId),
      );
      if (path === null) return err(ecadError('CANCELLED'));
      const target = path.toLowerCase().endsWith('.json') ? path : `${path}${fileExtension}`;
      try {
        await fs.writeText(target, `${JSON.stringify(checked.value, null, 2)}\n`);
      } catch (cause) {
        deps.logger.warn('symbol library export failed', { cause });
        return err(ecadError('SAVE_FAILED', undefined, 'write failed'));
      }
      return ok(null);
    },
  };
}
