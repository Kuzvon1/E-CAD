/**
 * Plugin-Ablage (ADR 0068, 0069): `plugins/<id>/plugin.json` und `main.js`, dazu `plugins/plugins.json` mit dem
 * bestätigten Manifest, der Prüfsumme, den Rechten und dem Zustand. Die Zustimmung gilt für die Prüfsumme; ein
 * Start liest die Dateien einmal, prüft sie und führt genau diese Bytes aus.
 */
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  PluginLimits,
  PluginManifestFileName,
  type EcadResult,
  type Logger,
  type PluginInfo,
  type PluginManifest,
  type PluginPermission,
} from '@ecad/core/contracts';
import { writeTextAtomic } from '../symbolLibraryFiles';
import { createQueue, readPlainFile, writeNewFile, type ReadProblem } from './files';
import { isPluginId, validatePluginManifest } from './manifest';

export const PluginCodeFileName = 'main.js';
export const PluginRegistryFileName = 'plugins.json';

export interface PluginConsentRequest {
  readonly manifest: PluginManifest;
  /** Ersetzt ein installiertes Plugin. */
  readonly update: boolean;
}

export interface PluginStoreDialogs {
  /** Pfad der gewählten `plugin.json` oder `null`. */
  pickPluginManifestPath(): Promise<string | null>;
  /** Nativer Dialog mit Name, Autor und Rechten; Vorgabeknopf „Abbrechen“. */
  confirmPluginInstall(request: PluginConsentRequest): Promise<boolean>;
}

export interface PluginStore {
  list(): Promise<EcadResult<readonly PluginInfo[]>>;
  install(beforeReplace: (id: string) => void): Promise<EcadResult<PluginInfo>>;
  setEnabled(id: string, enabled: boolean): Promise<EcadResult<PluginInfo>>;
  remove(id: string): Promise<EcadResult<null>>;
  /** Für den Start: nur eingeschaltet und unverändert. */
  load(id: string): Promise<
    EcadResult<{
      readonly manifest: PluginManifest;
      readonly code: string;
      readonly permissions: readonly PluginPermission[];
    }>
  >;
}

interface Entry {
  readonly manifest: PluginManifest;
  readonly checksum: string;
  readonly permissions: readonly PluginPermission[];
  readonly enabled: boolean;
}

interface Source {
  readonly manifest: PluginManifest;
  readonly manifestBytes: Buffer;
  readonly codeBytes: Buffer;
  readonly code: string;
  readonly checksum: string;
}

const failed = (reason: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, reason));

const readReason: Readonly<Record<ReadProblem, string>> = {
  missing: 'pluginFileMissing',
  notAFile: 'pluginFileLink',
  tooLarge: 'pluginFileTooLarge',
  encoding: 'pluginFileEncoding',
  unreadable: 'pluginFileUnreadable',
};

/** Über beide Dateien; die Länge des Manifests trennt sie eindeutig. */
export function pluginChecksum(manifest: Buffer, code: Buffer): string {
  return createHash('sha256')
    .update(`${String(manifest.length)}\n`)
    .update(manifest)
    .update(code)
    .digest('hex');
}

/** Manifest und Code aus einem Ordner lesen und prüfen. */
async function readSource(folder: string): Promise<EcadResult<Source>> {
  const manifest = await readPlainFile(
    join(folder, PluginManifestFileName),
    PluginLimits.manifestMaxBytes,
  );
  if (!manifest.ok) return failed(readReason[manifest.problem]);
  const code = await readPlainFile(join(folder, PluginCodeFileName), PluginLimits.codeMaxBytes);
  if (!code.ok) return failed(readReason[code.problem]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifest.text);
  } catch {
    return failed('pluginManifest');
  }
  const checked = validatePluginManifest(parsed);
  if (!checked.ok) return checked;
  return ok({
    manifest: checked.value,
    manifestBytes: manifest.bytes,
    codeBytes: code.bytes,
    code: code.text,
    checksum: pluginChecksum(manifest.bytes, code.bytes),
  });
}

export function createPluginStore(deps: {
  readonly dir: string;
  readonly dialogs: PluginStoreDialogs;
  readonly logger: Logger;
}): PluginStore {
  const { dir, logger } = deps;
  const registryPath = join(dir, PluginRegistryFileName);
  const queue = createQueue();

  async function readRegistry(): Promise<Map<string, Entry>> {
    const entries = new Map<string, Entry>();
    const file = await readPlainFile(
      registryPath,
      PluginLimits.maxPlugins * 2 * PluginLimits.manifestMaxBytes,
    );
    if (!file.ok) {
      if (file.problem !== 'missing') logger.warn('plugin registry unreadable', { ...file });
      return entries;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(file.text);
    } catch {
      logger.warn('plugin registry is not JSON');
      return entries;
    }
    const list = (parsed as { plugins?: unknown } | null)?.plugins;
    if (!Array.isArray(list)) return entries;
    for (const raw of list.slice(0, PluginLimits.maxPlugins)) {
      const entry = raw as Partial<Record<keyof Entry, unknown>> | null;
      const manifest = validatePluginManifest(entry?.manifest);
      if (!manifest.ok || typeof entry?.checksum !== 'string') {
        logger.warn('plugin registry entry ignored');
        continue;
      }
      const granted = Array.isArray(entry.permissions) ? (entry.permissions as unknown[]) : [];
      entries.set(manifest.value.id, {
        manifest: manifest.value,
        checksum: entry.checksum,
        permissions: manifest.value.permissions.filter((p) => granted.includes(p)),
        enabled: entry.enabled === true,
      });
    }
    return entries;
  }

  async function writeRegistry(entries: ReadonlyMap<string, Entry>): Promise<void> {
    await mkdir(dir, { recursive: true });
    const plugins = [...entries.values()];
    await writeTextAtomic(
      registryPath,
      `${JSON.stringify({ formatVersion: 1, plugins }, null, 2)}\n`,
    );
  }

  /** Installierte Dateien lesen; `null`, wenn sie nicht mehr dem Bestätigten entsprechen. */
  async function installed(id: string, entry: Entry): Promise<Source | null> {
    const folder = join(dir, id);
    const info = await lstat(folder).catch(() => null);
    if (info?.isDirectory() !== true) return null;
    const source = await readSource(folder);
    return source.ok && source.value.checksum === entry.checksum ? source.value : null;
  }

  const view = async (id: string, entry: Entry): Promise<PluginInfo> => ({
    manifest: entry.manifest,
    checksum: entry.checksum,
    enabled: entry.enabled,
    changed: (await installed(id, entry)) === null,
  });

  /** Erst vollständig daneben schreiben, dann umbenennen. */
  async function copy(source: Source): Promise<void> {
    const target = join(dir, source.manifest.id);
    const staging = join(dir, `.staging-${randomUUID()}`);
    const old = join(dir, `.old-${randomUUID()}`);
    await mkdir(staging, { recursive: true });
    try {
      await writeNewFile(join(staging, PluginManifestFileName), source.manifestBytes);
      await writeNewFile(join(staging, PluginCodeFileName), source.codeBytes);
      const present = await lstat(target).catch(() => null);
      if (present !== null) await rename(target, old);
      try {
        await rename(staging, target);
      } catch (cause) {
        if (present !== null) await rename(old, target);
        throw cause;
      }
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
    await rm(old, { recursive: true, force: true }).catch((cause: unknown) => {
      logger.warn('old plugin folder not removed', { cause });
    });
  }

  const guarded = <T>(task: () => Promise<EcadResult<T>>): Promise<EcadResult<T>> =>
    queue(async () => {
      try {
        return await task();
      } catch (cause) {
        logger.warn('plugin store failed', { cause });
        return err(ecadError('SAVE_FAILED', undefined, 'plugin store failed'));
      }
    });

  return {
    list: () =>
      guarded(async () => {
        const entries = await readRegistry();
        const infos = await Promise.all([...entries].map(([id, entry]) => view(id, entry)));
        return ok(infos.sort((a, b) => a.manifest.id.localeCompare(b.manifest.id)));
      }),

    async install(beforeReplace) {
      // Der Dialog blockiert die Ablage nicht; gelesen wird einmal, installiert genau das Gelesene.
      const path = await deps.dialogs.pickPluginManifestPath();
      if (path === null) return err(ecadError('CANCELLED'));
      if (basename(path).toLowerCase() !== PluginManifestFileName) {
        return failed('pluginNotManifest');
      }
      const source = await readSource(dirname(path));
      if (!source.ok) return source;
      const { manifest, checksum } = source.value;
      return guarded(async () => {
        const entries = await readRegistry();
        const present = entries.get(manifest.id);
        if (present === undefined && entries.size >= PluginLimits.maxPlugins) {
          return failed('pluginTooMany');
        }
        if (present?.checksum === checksum) {
          // Gleicher, schon bestätigter Inhalt: höchstens die Dateien wiederherstellen.
          if ((await installed(manifest.id, present)) !== null) {
            return ok(await view(manifest.id, present));
          }
        } else if (
          !(await deps.dialogs.confirmPluginInstall({ manifest, update: present !== undefined }))
        ) {
          return err(ecadError('CANCELLED'));
        }
        beforeReplace(manifest.id);
        await mkdir(dir, { recursive: true });
        await copy(source.value);
        const entry: Entry = {
          manifest,
          checksum,
          permissions: manifest.permissions,
          enabled: present?.enabled ?? true,
        };
        entries.set(manifest.id, entry);
        await writeRegistry(entries);
        return ok(await view(manifest.id, entry));
      });
    },

    setEnabled: (id, enabled) =>
      guarded(async () => {
        const entries = await readRegistry();
        const entry = entries.get(id);
        if (entry === undefined) return failed('pluginUnknown');
        const next = { ...entry, enabled };
        entries.set(id, next);
        await writeRegistry(entries);
        return ok(await view(id, next));
      }),

    remove: (id) =>
      guarded(async () => {
        const entries = await readRegistry();
        if (!isPluginId(id) || !entries.delete(id)) return failed('pluginUnknown');
        await writeRegistry(entries);
        // `rm` löst Verknüpfungen nur, es folgt ihnen nicht.
        await rm(join(dir, id), { recursive: true, force: true });
        return ok(null);
      }),

    load: (id) =>
      guarded(async () => {
        const entry = (await readRegistry()).get(id);
        if (entry === undefined) return failed('pluginUnknown');
        if (!entry.enabled) return failed('pluginDisabled');
        const source = await installed(id, entry);
        if (source === null) return failed('pluginChanged');
        return ok({
          manifest: entry.manifest,
          code: source.code,
          permissions: entry.permissions,
        });
      }),
  };
}
