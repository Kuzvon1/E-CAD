/**
 * Makrobibliothek (ADR 0065): `<userData>/macros/`, je Makro eine Datei. Die ID steht in der Datei; neue Dateien
 * heißen `<id>.ecadmacro.json`, nie nach dem Namen. Jede Datei gilt als fremd (Weitergeben ist Kopieren) und
 * wird im Worker geprüft. Überschrieben wird nur, was gelesen wurde und dieselbe ID trägt.
 */
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  MacroFormat,
  MacroLimits,
  type EcadResult,
  type IoWorkerClient,
  type Logger,
  type Macro,
  type MacroLibraryListing,
  type MacroSummary,
} from '@ecad/core/contracts';
import { createQueue, readPlainFile, writeNewFile, type ReadProblem } from '../plugins/files';
import { serializeMacro } from './serialize';

export interface MacroStore {
  list(): Promise<EcadResult<MacroLibraryListing>>;
  get(id: string): Promise<EcadResult<Macro>>;
  /** Anlegen oder ersetzen (gleiche ID). Der Inhalt wird erneut geprüft. */
  /** `trashPrevious`: die ersetzte Fassung zuerst in den Papierkorb legen statt sie zu überschreiben. */
  save(macro: Macro, options?: { readonly trashPrevious?: boolean }): Promise<EcadResult<null>>;
  remove(id: string): Promise<EcadResult<null>>;
}

export interface MacroStoreDeps {
  readonly dir: string;
  readonly io: IoWorkerClient;
  /**
   * Weitere Worker nur für die Liste: Die Prüfung kostet je Datei rund 2 ms, bei vielen neuen Dateien zu viel
   * für einen Thread. Ohne Angabe liest `io` allein.
   */
  readonly listReaders?: readonly IoWorkerClient[];
  /** Papierkorb des Betriebssystems (`shell.trashItem`). */
  readonly trash: (path: string) => Promise<void>;
  readonly logger: Logger;
}

export const macroFileSuffix = `.${MacroFormat.fileExtension}`;

interface Entry {
  readonly size: number;
  readonly mtimeMs: number;
  readonly summary: MacroSummary | null;
  /** Grund, falls `summary` fehlt. */
  readonly reason: string;
}

interface Found {
  readonly name: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly isFile: boolean;
}

export const macroReadReason: Readonly<Record<ReadProblem, string>> = {
  missing: 'macroFileUnreadable',
  notAFile: 'macroFileLink',
  tooLarge: 'macroTooLarge',
  encoding: 'macroInvalid',
  unreadable: 'macroFileUnreadable',
};

export const reasonOf = (error: {
  readonly params?: Readonly<Record<string, unknown>>;
}): string => {
  const reason = error.params?.['reason'];
  return typeof reason === 'string' ? reason : 'macroFileUnreadable';
};

const failed = (reason: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, reason));

const StatBatch = 64;
/** Aufträge, die je Worker gleichzeitig anstehen. */
const ReadsPerWorker = 4;
/** Bis hierhin lohnt der Start weiterer Worker nicht. */
export const ListPoolThreshold = 32;

export function createMacroStore(deps: MacroStoreDeps): MacroStore {
  const { dir, io, logger } = deps;
  const queue = createQueue();
  /** Je Dateiname; gelesen wird nur neu, wenn sich Größe oder Zeit ändern. */
  let cache = new Map<string, Entry>();
  let scanned = false;

  async function load(name: string): Promise<EcadResult<Macro>> {
    const file = await readPlainFile(join(dir, name), MacroLimits.fileMaxBytes);
    if (!file.ok) return failed(macroReadReason[file.problem]);
    const read = await io.run('readMacro', { bytes: file.bytes, unknownFields: 'reject' });
    return read.ok ? ok(read.value.macro) : read;
  }

  async function summarizeFile(
    name: string,
    reader: IoWorkerClient,
  ): Promise<EcadResult<MacroSummary>> {
    const file = await readPlainFile(join(dir, name), MacroLimits.fileMaxBytes);
    if (!file.ok) return failed(macroReadReason[file.problem]);
    return reader.run('summarizeMacro', { bytes: file.bytes });
  }

  async function findFiles(): Promise<Found[]> {
    const names = await readdir(dir).catch((cause: unknown) => {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
      return [] as string[];
    });
    const candidates = names
      .filter((n) => !n.startsWith('.') && n.toLowerCase().endsWith(macroFileSuffix))
      .sort();
    const found: Found[] = [];
    for (let i = 0; i < candidates.length; i += StatBatch) {
      const batch = await Promise.all(
        candidates.slice(i, i + StatBatch).map(async (name) => {
          // Verschwundene Dateien fallen einfach weg.
          const info = await lstat(join(dir, name)).catch(() => null);
          return info === null
            ? null
            : { name, size: info.size, mtimeMs: info.mtimeMs, isFile: info.isFile() };
        }),
      );
      for (const item of batch) if (item !== null) found.push(item);
    }
    return found;
  }

  /** Liest eine Datei in den Zwischenspeicher; `false`: der Worker ist dabei ausgefallen. */
  async function index(
    file: Found,
    next: Map<string, Entry>,
    reader: IoWorkerClient,
  ): Promise<boolean> {
    const entry = (summary: MacroSummary | null, reason: string): void => {
      next.set(file.name, { size: file.size, mtimeMs: file.mtimeMs, summary, reason });
    };
    if (!file.isFile) {
      entry(null, 'macroFileLink');
      return true;
    }
    const read = await summarizeFile(file.name, reader);
    if (read.ok) entry(read.value, '');
    else if (read.error.code === 'INTERNAL') return false;
    else entry(null, reasonOf(read.error));
    return true;
  }

  async function scan(): Promise<readonly Found[]> {
    const all = await findFiles();
    const files = all.slice(0, MacroLimits.maxLibraryFiles);
    const next = new Map<string, Entry>();
    const changed = files.filter((file) => {
      const known = cache.get(file.name);
      if (known?.size !== file.size || known.mtimeMs !== file.mtimeMs) return true;
      next.set(file.name, known);
      return false;
    });
    const retry: Found[] = [];
    const pool = deps.listReaders ?? [];
    const readers = changed.length > ListPoolThreshold && pool.length > 0 ? pool : [io];
    let at = 0;
    const lane = async (reader: IoWorkerClient): Promise<void> => {
      for (let file = changed[at++]; file !== undefined; file = changed[at++]) {
        if (!(await index(file, next, reader))) retry.push(file);
      }
    };
    await Promise.all(
      readers.flatMap((reader) => Array.from({ length: ReadsPerWorker }, () => lane(reader))),
    );
    // Ein Ausfall eines Workers trifft alle wartenden Aufträge: einzeln wiederholen, erst dann ist die Datei schuld.
    for (const file of retry) {
      if (await index(file, next, io)) continue;
      next.set(file.name, {
        size: file.size,
        mtimeMs: file.mtimeMs,
        summary: null,
        reason: 'macroFileUnreadable',
      });
    }
    cache = next;
    scanned = true;
    return all;
  }

  /** ID → Dateiname. Bei doppelter ID gewinnt `<id>.ecadmacro.json`, sonst der erste Name. */
  function primaries(): Map<string, string> {
    const byId = new Map<string, string>();
    for (const [name, { summary }] of [...cache].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (summary === null) continue;
      if (!byId.has(summary.id) || name === `${summary.id}${macroFileSuffix}`) {
        byId.set(summary.id, name);
      }
    }
    return byId;
  }

  async function unchanged(name: string): Promise<boolean> {
    const known = cache.get(name);
    const info = await lstat(join(dir, name)).catch(() => null);
    return info !== null && known?.size === info.size && known.mtimeMs === info.mtimeMs;
  }

  async function freeName(id: string): Promise<string> {
    for (let n = 1; ; n++) {
      const name = `${id}${n === 1 ? '' : `_${String(n)}`}${macroFileSuffix}`;
      if ((await lstat(join(dir, name)).catch(() => null)) === null) return name;
    }
  }

  const guarded = <T>(task: () => Promise<EcadResult<T>>): Promise<EcadResult<T>> =>
    queue(async () => {
      try {
        return await task();
      } catch (cause) {
        logger.warn('macro library failed', { cause });
        return err(ecadError('FILE_ACCESS_DENIED', undefined, 'macro library failed'));
      }
    });

  return {
    list: () =>
      guarded(async () => {
        const all = await scan();
        const byId = primaries();
        const macros: MacroSummary[] = [];
        const invalidFiles: { fileName: string; reason: string }[] = [];
        for (const [fileName, entry] of cache) {
          if (entry.summary === null) invalidFiles.push({ fileName, reason: entry.reason });
          else if (byId.get(entry.summary.id) === fileName) macros.push(entry.summary);
          else invalidFiles.push({ fileName, reason: 'macroDuplicateId' });
        }
        const excess = all[MacroLimits.maxLibraryFiles];
        if (excess !== undefined) {
          invalidFiles.push({ fileName: excess.name, reason: 'macroTooMany' });
        }
        macros.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
        invalidFiles.sort((a, b) => a.fileName.localeCompare(b.fileName));
        return ok({ macros, invalidFiles });
      }),

    get: (id) =>
      guarded(async () => {
        await scan();
        const name = primaries().get(id);
        if (name === undefined) return failed('macroUnknown');
        const read = await load(name);
        return read.ok && read.value.id !== id ? failed('macroUnknown') : read;
      }),

    save: (macro, options) =>
      guarded(async () => {
        const bytes = serializeMacro(macro);
        if (bytes === null) return failed('macroTooLarge');
        // Auch Inhalt aus dem Renderer ist nicht vertrauenswürdig: geprüft wird genau das, was gespeichert wird.
        const checked = await io.run('summarizeMacro', { bytes });
        if (!checked.ok) return checked;
        const { id } = checked.value;
        if (!scanned) await scan();
        let present = primaries().get(id);
        if (present !== undefined && !(await unchanged(present))) {
          await scan();
          present = primaries().get(id);
        }
        if (present === undefined && cache.size >= MacroLimits.maxLibraryFiles) {
          return failed('macroTooMany');
        }
        if (options?.trashPrevious === true && present !== undefined) {
          try {
            // Schlägt der Papierkorb fehl, bleibt die alte Fassung unverändert.
            await deps.trash(join(dir, present));
            cache.delete(present);
          } catch (cause) {
            logger.warn('macro replace failed', { cause });
            return err(ecadError('SAVE_FAILED', { reason: 'macroDelete' }, 'trash failed'));
          }
        }
        try {
          await mkdir(dir, { recursive: true });
          const name = present ?? (await freeName(id));
          await writeAtomic(join(dir, name), bytes);
          const info = await lstat(join(dir, name));
          cache.set(name, {
            size: info.size,
            mtimeMs: info.mtimeMs,
            summary: checked.value,
            reason: '',
          });
        } catch (cause) {
          logger.warn('macro save failed', { cause });
          return err(ecadError('SAVE_FAILED', { reason: 'macroWrite' }, 'write failed'));
        }
        return ok(null);
      }),

    remove: (id) =>
      guarded(async () => {
        await scan();
        const name = primaries().get(id);
        if (name === undefined) return failed('macroUnknown');
        try {
          // Nie endgültig löschen: Schlägt der Papierkorb fehl, bleibt die Datei.
          await deps.trash(join(dir, name));
        } catch (cause) {
          logger.warn('macro delete failed', { cause });
          return err(ecadError('SAVE_FAILED', { reason: 'macroDelete' }, 'trash failed'));
        }
        cache.delete(name);
        return ok(null);
      }),
  };

  /** Daneben schreiben, auf den Datenträger bringen, umbenennen: ein Abbruch lässt die alte Fassung stehen. */
  async function writeAtomic(path: string, content: Buffer): Promise<void> {
    const temp = join(dir, `.${randomUUID()}.tmp`);
    try {
      await writeNewFile(temp, content);
      await rename(temp, path);
    } catch (cause) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw cause;
    }
  }
}
