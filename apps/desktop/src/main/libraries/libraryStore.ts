/**
 * Eigene Symbolbibliotheken (ADR 0097): `<userData>/symbol-libraries/`, je Bibliothek eine Datei
 * `<libraryId>.ecadlib.json`. Maßgebend ist die Kennung in der Datei. Jede Datei gilt als fremd: Verknüpfungen werden
 * nicht verfolgt, die Größe wird vor dem Lesen geprüft, der Inhalt im Worker. Geschrieben wird atomar; die ersetzte
 * Fassung geht vorher in den Papierkorb.
 */
import { randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  ProjectSymbolLibraryId,
  SymbolLibraryFormat,
  SymbolLimits,
  UserLibraryLimits,
  type EcadError,
  type EcadResult,
  type IoWorkerClient,
  type LibraryIpcInvokeMap,
  type LibraryReplaceKind,
  type Logger,
  type SymbolLibraryFile,
  type UserLibraryListing,
} from '@ecad/core/contracts';
import { BuiltinLibraryIds } from '@ecad/symbols';
import { safeFileName } from '../fileNames';
import { createQueue, writeNewFile } from '../plugins/files';
import { fileChecksum } from './readLibrary';

export const libraryFileSuffix = `.${SymbolLibraryFormat.fileExtension}`;

export interface LibraryDialogs {
  pickSymbolLibraryImportPath(): Promise<string | null>;
}

export interface LibraryStore {
  list(): Promise<EcadResult<UserLibraryListing>>;
  get(libraryId: string): Promise<EcadResult<SymbolLibraryFile>>;
  /** Dialog und Prüfung, speichert noch nichts. */
  pick(): Promise<EcadResult<LibraryIpcInvokeMap['user-library:pick']['response']>>;
  store(
    file: SymbolLibraryFile,
    expectedChecksum: string | null,
  ): Promise<EcadResult<{ readonly checksum: string }>>;
  remove(libraryId: string): Promise<EcadResult<null>>;
}

export interface LibraryStoreDeps {
  readonly dir: string;
  readonly io: IoWorkerClient;
  readonly dialogs: LibraryDialogs;
  /** Papierkorb des Betriebssystems (`shell.trashItem`). */
  readonly trash: (path: string) => Promise<void>;
  /** Nur für Tests: Umbenennen, um einen Abbruch beim Schreiben nachzustellen. */
  readonly rename?: (from: string, to: string) => Promise<void>;
  /** Wie lange und bis zu welcher Dateigröße (Summe) beim Auflisten Geprüftes auf den ersten Abruf wartet. */
  readonly retain?: { readonly ms: number; readonly maxBytes: number };
  readonly logger: Logger;
}

type Info = UserLibraryListing['libraries'][number];

interface Entry {
  readonly size: number;
  readonly mtimeMs: number;
  readonly info: Info | null;
  /** Grund, falls `info` fehlt. */
  readonly reason: string;
}

interface Read {
  readonly file: SymbolLibraryFile;
  readonly checksum: string;
  readonly size: number;
}

const DefaultRetain = { ms: 30_000, maxBytes: 64 * 1024 * 1024 };

const failed = (reason: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, reason));

/** Gründe, die die Verwaltung einzeln benennt; alles andere heißt „ungültig“. */
const ListedReasons = new Set([
  'notJson',
  'fileTooLarge',
  'builtinId',
  'reservedId',
  'libraryFileLink',
  'libraryUnreadable',
]);

const listedReason = (error: EcadError): string => {
  const reason = error.params?.['reason'];
  return typeof reason === 'string' && ListedReasons.has(reason) ? reason : 'libraryInvalid';
};

/** `null`: Kennung frei verwendbar. */
function lockedId(libraryId: string): string | null {
  if (BuiltinLibraryIds.includes(libraryId)) return 'builtinId';
  return libraryId === ProjectSymbolLibraryId ? 'reservedId' : null;
}

/** Dateiname zur Kennung; Gerätenamen von Windows bekommen einen Unterstrich. */
export const libraryFileName = (libraryId: string): string =>
  safeFileName(`${libraryId}${libraryFileSuffix}`, `library${libraryFileSuffix}`);

/** Versionen haben genau drei Zahlen (`SymbolLimits.versionPattern`). */
function compareVersions(a: string, b: string): number {
  const left = a.split('.');
  const right = b.split('.');
  for (let i = 0; i < 3; i++) {
    const x = left[i] ?? '';
    const y = right[i] ?? '';
    // Ohne führende Nullen: längere Zahl ist größer; so gehen auch sehr große Zahlen.
    if (x !== y) return x.length !== y.length ? x.length - y.length : x < y ? -1 : 1;
  }
  return 0;
}

const sortKeys = (_key: string, value: unknown): unknown =>
  typeof value !== 'object' || value === null || Array.isArray(value)
    ? value
    : Object.fromEntries(
        Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
      );

const canonical = (file: SymbolLibraryFile): string => JSON.stringify(file, sortKeys);

export function createLibraryStore(deps: LibraryStoreDeps): LibraryStore {
  const { dir, io, logger } = deps;
  const move = deps.rename ?? rename;
  const queue = createQueue();
  /** Je Dateiname; gelesen wird nur neu, wenn sich Größe oder Zeit ändern. */
  let cache = new Map<string, Entry>();
  /** Die erste Datei jenseits der Grenze von `maxLibraries`. */
  let excess: string | null = null;
  /** Je Dateiname der beim Auflisten geprüfte Inhalt, bis zum ersten `get` oder zum Ablauf. */
  const retain = deps.retain ?? DefaultRetain;
  const retained = new Map<string, Read>();
  let retainedBytes = 0;
  let expiry: NodeJS.Timeout | undefined;

  function release(name: string): Read | undefined {
    const read = retained.get(name);
    if (read !== undefined) {
      retained.delete(name);
      retainedBytes -= read.size;
    }
    return read;
  }

  function keep(name: string, read: Read): void {
    release(name);
    if (retainedBytes + read.size > retain.maxBytes) return;
    retained.set(name, read);
    retainedBytes += read.size;
  }

  /** Alles verfällt gemeinsam, auch wenn `get` nie kommt. */
  function expireLater(): void {
    clearTimeout(expiry);
    if (retained.size === 0) return;
    expiry = setTimeout(() => {
      retained.clear();
      retainedBytes = 0;
    }, retain.ms);
    expiry.unref();
  }

  async function parse(
    bytes: Uint8Array,
    unknownFields: 'reject' | 'strip',
  ): Promise<EcadResult<Read>> {
    const read = await io.run('readSymbolLibrary', { bytes, unknownFields });
    if (!read.ok) return read;
    const locked = lockedId(read.value.file.libraryId);
    if (locked !== null)
      return err(ecadError('INVALID_SYMBOL_LIBRARY', { reason: locked }, locked));
    return ok({ ...read.value, size: bytes.length });
  }

  /**
   * Eine Datei des Ordners; Verknüpfungen (auch Junctions) werden nicht verfolgt. Hat sie noch die Prüfsumme von
   * `known`, entfällt die zweite Prüfung.
   */
  async function load(name: string, known?: Read): Promise<EcadResult<Read>> {
    const path = join(dir, name);
    const info = await lstat(path);
    if (!info.isFile()) return failed('libraryFileLink');
    if (info.size > SymbolLimits.libraryFileMaxBytes) return failed('fileTooLarge');
    const bytes = new Uint8Array(await readFile(path));
    if (known?.checksum === fileChecksum(bytes)) return ok(known);
    return parse(bytes, 'strip');
  }

  async function scan(keepContent = false): Promise<void> {
    const names = await readdir(dir).catch((cause: unknown) => {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
      return [] as string[];
    });
    const candidates = names
      .filter((n) => !n.startsWith('.') && n.toLowerCase().endsWith(libraryFileSuffix))
      .sort();
    excess = candidates[UserLibraryLimits.maxLibraries] ?? null;
    const next = new Map<string, Entry>();
    let total = 0;
    for (const name of candidates.slice(0, UserLibraryLimits.maxLibraries)) {
      // Verschwundene Dateien fallen einfach weg.
      const info = await lstat(join(dir, name)).catch(() => null);
      if (info === null) continue;
      const { size, mtimeMs } = info;
      const put = (entry: Info | null, reason: string): void => {
        next.set(name, { size, mtimeMs, info: entry, reason });
      };
      if (!info.isFile()) {
        put(null, 'libraryFileLink');
        continue;
      }
      if (size > SymbolLimits.libraryFileMaxBytes) {
        put(null, 'fileTooLarge');
        continue;
      }
      if (total + size > UserLibraryLimits.maxTotalBytes) {
        put(null, 'libraryTotalTooLarge');
        continue;
      }
      total += size;
      const known = cache.get(name);
      if (
        known?.size === size &&
        known.mtimeMs === mtimeMs &&
        known.reason !== 'libraryTotalTooLarge'
      ) {
        next.set(name, known);
        continue;
      }
      let read: EcadResult<Read>;
      try {
        read = await load(name);
      } catch (cause) {
        logger.warn('symbol library unreadable', { cause });
        read = failed('libraryUnreadable');
      }
      if (!read.ok) {
        // Ein Ausfall des Workers ist keine Eigenschaft der Datei: nächstes Mal neu lesen.
        if (read.error.code === 'INTERNAL') {
          next.set(name, { size: -1, mtimeMs, info: null, reason: 'libraryUnreadable' });
        } else put(null, listedReason(read.error));
        continue;
      }
      const { file, checksum } = read.value;
      if (keepContent) keep(name, read.value);
      put(
        {
          libraryId: file.libraryId,
          version: file.version,
          name: file.name,
          license: file.license,
          connectionGrid: file.connectionGrid,
          symbolCount: file.symbols.length,
          builtin: false,
          checksum,
        },
        '',
      );
    }
    cache = next;
    for (const name of retained.keys()) if (!next.has(name)) release(name);
    if (keepContent) expireLater();
  }

  /** Kennung → Dateiname. Bei doppelter Kennung gilt der richtige Dateiname, sonst der erste. */
  function primaries(): Map<string, string> {
    const byId = new Map<string, string>();
    for (const [name, { info }] of cache) {
      if (info === null) continue;
      if (!byId.has(info.libraryId) || name === libraryFileName(info.libraryId)) {
        byId.set(info.libraryId, name);
      }
    }
    return byId;
  }

  /** Die gültige Datei der Kennung, frisch gelesen; `once` gibt den beim Auflisten geprüften Inhalt ab. */
  async function current(
    libraryId: string,
    once = false,
  ): Promise<{ readonly name: string; readonly read: Read } | null> {
    await scan();
    const name = primaries().get(libraryId);
    if (name === undefined) return null;
    const read = await load(name, once ? release(name) : undefined);
    return read.ok && read.value.file.libraryId === libraryId ? { name, read: read.value } : null;
  }

  async function freeName(libraryId: string): Promise<string> {
    const base = libraryFileName(libraryId).slice(0, -libraryFileSuffix.length);
    for (let n = 1; ; n++) {
      const name = `${base}${n === 1 ? '' : `_${String(n)}`}${libraryFileSuffix}`;
      if ((await lstat(join(dir, name)).catch(() => null)) === null) return name;
    }
  }

  const guarded = <T>(task: () => Promise<EcadResult<T>>): Promise<EcadResult<T>> =>
    queue(async () => {
      try {
        return await task();
      } catch (cause) {
        logger.warn('symbol libraries failed', { cause });
        return err(ecadError('FILE_ACCESS_DENIED', undefined, 'symbol libraries failed'));
      }
    });

  return {
    list: () =>
      guarded(async () => {
        await scan(true);
        const byId = primaries();
        const libraries: Info[] = [];
        const invalidFiles: { fileName: string; reason: string }[] = [];
        for (const [fileName, entry] of cache) {
          if (entry.info === null) invalidFiles.push({ fileName, reason: entry.reason });
          else if (byId.get(entry.info.libraryId) === fileName) libraries.push(entry.info);
          else invalidFiles.push({ fileName, reason: 'libraryDuplicate' });
        }
        if (excess !== null) invalidFiles.push({ fileName: excess, reason: 'libraryTooMany' });
        libraries.sort((a, b) => (a.libraryId < b.libraryId ? -1 : 1));
        return ok({ libraries, invalidFiles });
      }),

    get: (libraryId) =>
      guarded(async () => {
        const found = await current(libraryId, true);
        return found === null ? failed('libraryUnknown') : ok(found.read.file);
      }),

    // Ohne Warteschlange um den Dialog: Er hält nichts auf.
    async pick() {
      const path = await deps.dialogs.pickSymbolLibraryImportPath();
      if (path === null) return err(ecadError('CANCELLED'));
      return guarded(async () => {
        const info = await stat(path);
        if (!info.isFile() || info.size > SymbolLimits.libraryFileMaxBytes) {
          return err(ecadError('INVALID_SYMBOL_LIBRARY', { reason: 'fileTooLarge' }, 'too large'));
        }
        const picked = await parse(new Uint8Array(await readFile(path)), 'strip');
        if (!picked.ok) return picked;
        const { file } = picked.value;
        const present = await current(file.libraryId);
        let replaces: LibraryReplaceKind = 'new';
        if (present !== null) {
          const order = compareVersions(file.version, present.read.file.version);
          if (order > 0) replaces = 'newer';
          else if (order < 0) replaces = 'older';
          else {
            replaces =
              canonical(file) === canonical(present.read.file) ? 'same' : 'sameVersionDifferent';
          }
        }
        return ok({
          file,
          replaces,
          currentVersion: present?.read.file.version ?? null,
          currentChecksum: present?.read.checksum ?? null,
        });
      });
    },

    store: (file, expectedChecksum) =>
      guarded(async () => {
        const bytes = Buffer.from(`${JSON.stringify(file, null, 2)}\n`, 'utf8');
        if (bytes.length > SymbolLimits.libraryFileMaxBytes) return failed('fileTooLarge');
        // Geprüft wird genau das, was gespeichert wird.
        const checked = await parse(new Uint8Array(bytes), 'reject');
        if (!checked.ok) return checked;
        const { libraryId } = checked.value.file;
        const present = await current(libraryId);
        if ((present?.read.checksum ?? null) !== expectedChecksum) return failed('libraryChanged');
        if (present === null && cache.size >= UserLibraryLimits.maxLibraries) {
          return failed('libraryTooMany');
        }
        const used = [...cache.values()].reduce(
          (sum, e) => sum + (e.info === null ? 0 : e.size),
          0,
        );
        if (used - (present?.read.size ?? 0) + bytes.length > UserLibraryLimits.maxTotalBytes) {
          return failed('libraryTotalTooLarge');
        }
        const temp = join(dir, `.${randomUUID()}.tmp`);
        try {
          await mkdir(dir, { recursive: true });
          const name = present?.name ?? (await freeName(libraryId));
          await writeNewFile(temp, bytes);
          if (present !== null) {
            // Eine Kopie in den Papierkorb: Die gültige Datei verschwindet so zu keinem Zeitpunkt.
            const old = join(dir, `${name}.${present.read.file.version}.old`);
            await copyFile(join(dir, name), old);
            try {
              await deps.trash(old);
            } catch (cause) {
              await rm(old, { force: true }).catch(() => undefined);
              await rm(temp, { force: true }).catch(() => undefined);
              logger.warn('symbol library replace failed', { cause });
              return err(ecadError('SAVE_FAILED', { reason: 'libraryDelete' }, 'trash failed'));
            }
          }
          await move(temp, join(dir, name));
        } catch (cause) {
          await rm(temp, { force: true }).catch(() => undefined);
          logger.warn('symbol library save failed', { cause });
          return err(ecadError('SAVE_FAILED', { reason: 'libraryWrite' }, 'write failed'));
        }
        return ok({ checksum: fileChecksum(bytes) });
      }),

    remove: (libraryId) =>
      guarded(async () => {
        await scan();
        const name = primaries().get(libraryId);
        if (name === undefined) return failed('libraryUnknown');
        try {
          // Nie endgültig löschen: Schlägt der Papierkorb fehl, bleibt die Datei.
          await deps.trash(join(dir, name));
        } catch (cause) {
          logger.warn('symbol library remove failed', { cause });
          return err(ecadError('SAVE_FAILED', { reason: 'libraryDelete' }, 'trash failed'));
        }
        cache.delete(name);
        return ok(null);
      }),
  };
}
