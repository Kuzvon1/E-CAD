import { ecadError, err, ok, serializeNetlist, validateNetlistFile } from '@ecad/core';
import {
  NetlistFormat,
  NetlistLimits,
  type EcadResult,
  type Logger,
  type NetlistExportRequest,
} from '@ecad/core/contracts';
import { nodeSymbolLibraryFileSystem } from './symbolLibraryFiles';

/** Speichern-Dialog für die Netzliste (Pfade bleiben in Main, ADR 0013/0020). */
export interface NetlistFileDialogs {
  pickNetlistExportPath(suggestedFileName: string): Promise<string | null>;
}

export interface NetlistFileSystem {
  writeText(path: string, content: string): Promise<void>;
}

export interface NetlistFiles {
  /**
   * Prüft die Netzliste erneut (core), serialisiert kanonisch (nie den Text des Renderers), fragt den
   * Pfad ab und schreibt atomar. Fehler: `CANCELLED`, `VALIDATION_FAILED`, `SAVE_FAILED`.
   */
  exportFile(request: NetlistExportRequest): Promise<EcadResult<null>>;
}

const fileExtension = `.${NetlistFormat.fileExtension}`;

/** Dateiname mit Endung `.ecadnet.json`; der Name ist bereits vom IPC-Validator geprüft. */
export function toNetlistFileName(suggestedName: string): string {
  const trimmed = suggestedName.trim();
  return `${trimmed.length > 0 ? trimmed : 'netlist'}${fileExtension}`;
}

export function createNetlistFiles(deps: {
  readonly dialogs: NetlistFileDialogs;
  readonly fs?: NetlistFileSystem;
  readonly logger: Logger;
}): NetlistFiles {
  const fs = deps.fs ?? nodeSymbolLibraryFileSystem;
  return {
    async exportFile(request) {
      const checked = validateNetlistFile(request.file);
      if (!checked.ok) return checked;
      const text = serializeNetlist(checked.value);
      if (new TextEncoder().encode(text).length > NetlistLimits.fileMaxBytes) {
        return err(ecadError('VALIDATION_FAILED', undefined, 'netlist too large'));
      }
      const path = await deps.dialogs.pickNetlistExportPath(
        toNetlistFileName(request.suggestedName),
      );
      if (path === null) return err(ecadError('CANCELLED'));
      const target = path.toLowerCase().endsWith('.json') ? path : `${path}${fileExtension}`;
      try {
        await fs.writeText(target, text);
      } catch (cause) {
        deps.logger.warn('netlist export failed', { cause });
        return err(ecadError('SAVE_FAILED', { reason: 'netlistWrite' }, 'write failed'));
      }
      return ok(null);
    },
  };
}
