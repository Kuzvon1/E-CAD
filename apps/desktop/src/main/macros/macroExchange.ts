/** Makros als Dateien weitergeben: Import mehrerer Dateien mit Rückfrage je gleicher ID, Export einer Datei. */
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  MacroFormat,
  MacroLimits,
  type EcadResult,
  type ExtensionIpcInvokeMap,
  type IoWorkerClient,
  type Logger,
} from '@ecad/core/contracts';
import { pathExists, pickSaveTarget } from '../exchange/saveTarget';
import { readPlainFile } from '../plugins/files';
import { writeTextAtomic } from '../symbolLibraryFiles';
import { macroReadReason, reasonOf, type MacroStore } from './macroStore';
import { serializeMacro } from './serialize';

export type MacroConflictChoice = 'replace' | 'copy' | 'skip';

export interface MacroExchangeDialogs {
  pickMacroImportPaths(): Promise<readonly string[] | null>;
  /** `offerAll`: Es folgen weitere Dateien, „für alle“ wird angeboten. */
  confirmMacroConflict(info: {
    readonly name: string;
    /** Name des Makros in der Bibliothek, das ersetzt würde. */
    readonly existingName: string;
    readonly fileName: string;
    readonly offerAll: boolean;
  }): Promise<{ readonly choice: MacroConflictChoice; readonly applyToAll: boolean }>;
  pickMacroExportPath(suggestedFileName: string): Promise<string | null>;
}

type ImportResponse = ExtensionIpcInvokeMap['macro:import']['response'];

export interface MacroExchange {
  importFiles(): Promise<EcadResult<ImportResponse>>;
  exportFile(id: string): Promise<EcadResult<null>>;
}

/** Vorschlag für den Dateinamen aus dem Makronamen; nur für den Speichern-Dialog. */
export function toMacroFileName(name: string): string {
  const cleaned = name
    // eslint-disable-next-line no-control-regex -- Steuerzeichen sind in Dateinamen ungültig
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .slice(0, 80)
    .replace(/^[. ]+|[. ]+$/g, '');
  if (cleaned === '') return 'macro';
  return /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(cleaned) ? `_${cleaned}` : cleaned;
}

export function createMacroExchange(deps: {
  readonly store: MacroStore;
  readonly io: IoWorkerClient;
  readonly dialogs: MacroExchangeDialogs;
  readonly logger: Logger;
}): MacroExchange {
  const { store, io, dialogs, logger } = deps;

  return {
    async importFiles() {
      const paths = await dialogs.pickMacroImportPaths();
      if (paths === null || paths.length === 0) return err(ecadError('CANCELLED'));
      const listing = await store.list();
      if (!listing.ok) return listing;
      /** ID → Name der Fassung, die gerade in der Bibliothek liegt. */
      const known = new Map(listing.value.macros.map((macro) => [macro.id, macro.name] as const));
      const importedIds: string[] = [];
      const skipped: { fileName: string; reason: string }[] = [];
      let strippedFields = false;
      let forAll: MacroConflictChoice | null = null;

      for (const [i, path] of paths.entries()) {
        const fileName = basename(path);
        const skip = (reason: string) => skipped.push({ fileName, reason });
        if (i >= MacroLimits.maxLibraryFiles) {
          skip('macroTooMany');
          continue;
        }
        const file = await readPlainFile(path, MacroLimits.fileMaxBytes);
        if (!file.ok) {
          skip(macroReadReason[file.problem]);
          continue;
        }
        const read = await io.run('readMacro', { bytes: file.bytes, unknownFields: 'strip' });
        if (!read.ok) {
          skip(reasonOf(read.error));
          continue;
        }
        let { macro } = read.value;
        let replaces = false;
        const existingName = known.get(macro.id);
        if (existingName !== undefined) {
          let choice: MacroConflictChoice | null = forAll;
          if (choice === null) {
            const answer = await dialogs.confirmMacroConflict({
              name: macro.name,
              existingName,
              fileName,
              offerAll: i < paths.length - 1,
            });
            choice = answer.choice;
            if (answer.applyToAll) forAll = choice;
          }
          if (choice === 'skip') {
            skip('macroSkipped');
            continue;
          }
          if (choice === 'copy') macro = { ...macro, id: randomUUID() };
          else replaces = true;
        }
        const saved = await store.save(macro, { trashPrevious: replaces });
        if (!saved.ok) {
          skip(reasonOf(saved.error));
          continue;
        }
        known.set(macro.id, macro.name);
        importedIds.push(macro.id);
        if (read.value.strippedFields.length > 0) {
          strippedFields = true;
          logger.warn('macro import: unknown fields ignored', {
            fields: read.value.strippedFields.slice(0, 50),
          });
        }
      }
      return ok({ importedIds, skipped, strippedFields });
    },

    async exportFile(id) {
      const macro = await store.get(id);
      if (!macro.ok) return macro;
      const bytes = serializeMacro(macro.value);
      if (bytes === null) {
        return err(ecadError('VALIDATION_FAILED', { reason: 'macroTooLarge' }, 'too large'));
      }
      const path = await pickSaveTarget(
        (suggestion) => dialogs.pickMacroExportPath(suggestion),
        pathExists,
        toMacroFileName(macro.value.name),
        MacroFormat.fileExtension,
      );
      if (path === null) return err(ecadError('CANCELLED'));
      try {
        await writeTextAtomic(path, bytes.toString('utf8'));
      } catch (cause) {
        logger.warn('macro export failed', { cause });
        return err(ecadError('SAVE_FAILED', { reason: 'exportWrite' }, 'write failed'));
      }
      return ok(null);
    },
  };
}
