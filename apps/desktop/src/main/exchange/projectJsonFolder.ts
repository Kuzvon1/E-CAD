/**
 * Der JSON-Ordner auf der Platte (ADR 0054). Alles über `lstat`: Verknüpfungen werden weder gelesen noch
 * verfolgt. Gelöscht werden ausschließlich überholte Dateien `pages/*.json` in einem Ordner mit gültiger
 * `project.json` dieses Formats.
 */
import type { Stats } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  ProjectJsonDocumentVersion,
  ProjectJsonFormat,
  ProjectJsonLimits,
  type EcadResult,
  type ProjectJsonFile,
} from '@ecad/core/contracts';
import { writeBytesAtomic } from '../reports/reportFiles';

const { projectFile, dataDirectory, pagesDirectory } = ProjectJsonFormat;

const lstatOrNull = async (path: string): Promise<Stats | null> => {
  try {
    return await lstat(path);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw cause;
  }
};

const invalid = (reason: string, file = ''): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason, file }, `project folder: ${reason}`));

/** `project.json` dieses Formats und nicht neuer als diese Version. */
async function checkHeader(path: string): Promise<EcadResult<null>> {
  const stats = await lstatOrNull(path);
  if (!stats?.isFile() || stats.size > ProjectJsonLimits.maxFileBytes) {
    return invalid('jsonForeignFolder');
  }
  let header: unknown;
  try {
    header = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return invalid('jsonForeignFolder');
  }
  const h = header as Record<string, unknown> | null;
  if (typeof h !== 'object' || h?.['format'] !== ProjectJsonFormat.id) {
    return invalid('jsonForeignFolder');
  }
  const newer = (value: unknown, current: number) => typeof value !== 'number' || value > current;
  if (
    newer(h['formatVersion'], ProjectJsonFormat.version) ||
    newer(h['documentVersion'], ProjectJsonDocumentVersion)
  ) {
    return invalid('jsonTooNew', projectFile);
  }
  return ok(null);
}

export interface FolderPlan {
  /** Neue oder geänderte Dateien, `project.json` zuletzt. */
  readonly write: readonly ProjectJsonFile[];
  readonly unchangedCount: number;
  /** Überholte Seitendateien, relativ zum Ordner. */
  readonly remove: readonly string[];
  /** Vorhandene Dateien, die dabei verändert oder entfernt werden (Rückfrage). */
  readonly overwriteCount: number;
}

/** Prüft den Zielordner und legt fest, was zu tun ist. Schreibt nichts. */
export async function planProjectFolder(
  root: string,
  files: readonly ProjectJsonFile[],
): Promise<EcadResult<FolderPlan>> {
  const rootStats = await lstatOrNull(root);
  let existing = false;
  if (rootStats !== null) {
    if (!rootStats.isDirectory()) return invalid('jsonForeignFolder');
    if ((await readdir(root)).length > 0) {
      const header = await checkHeader(join(root, projectFile));
      if (!header.ok) return header;
      existing = true;
      for (const directory of [dataDirectory, pagesDirectory]) {
        const stats = await lstatOrNull(join(root, directory));
        if (stats !== null && !stats.isDirectory()) return invalid('jsonForeignFolder', directory);
      }
    }
  }

  const write: ProjectJsonFile[] = [];
  let unchangedCount = 0;
  let overwriteCount = 0;
  for (const file of files) {
    const path = join(root, ...file.path.split('/'));
    const stats = existing ? await lstatOrNull(path) : null;
    if (stats !== null) {
      // Eine Verknüpfung wird nicht gelesen; das Umbenennen ersetzt sie, ohne ihr Ziel zu berühren.
      if (stats.isFile() && stats.size === file.bytes.length) {
        if (Buffer.from(file.bytes).equals(await readFile(path))) {
          unchangedCount++;
          continue;
        }
      }
      overwriteCount++;
    }
    write.push(file);
  }
  write.sort((a, b) => Number(a.path === projectFile) - Number(b.path === projectFile));

  const remove: string[] = [];
  if (existing && (await lstatOrNull(join(root, pagesDirectory))) !== null) {
    const kept = new Set(files.map((file) => file.path));
    for (const entry of await readdir(join(root, pagesDirectory), { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name.startsWith('.')) continue;
      const relative = `${pagesDirectory}/${entry.name}`;
      if (kept.has(relative)) continue;
      // Nur in der Schreibweise abweichend: auf Windows dieselbe Datei, sie bleibt.
      const twin = files.find((file) => file.path.toLowerCase() === relative.toLowerCase());
      if (twin !== undefined) {
        const [a, b] = await Promise.all([
          lstatOrNull(join(root, ...twin.path.split('/'))),
          lstatOrNull(join(root, pagesDirectory, entry.name)),
        ]);
        if (a !== null && a.ino === b?.ino) continue;
      }
      remove.push(relative);
    }
  }
  overwriteCount += remove.length;
  return ok({ write, unchangedCount, remove, overwriteCount });
}

/** Schreibt jede Datei atomar (`project.json` zuletzt) und entfernt danach die überholten Seiten. */
export async function applyProjectFolder(root: string, plan: FolderPlan): Promise<void> {
  await mkdir(join(root, dataDirectory), { recursive: true });
  await mkdir(join(root, pagesDirectory), { recursive: true });
  const header = plan.write.find((file) => file.path === projectFile);
  const put = (file: ProjectJsonFile) =>
    writeBytesAtomic(join(root, ...file.path.split('/')), file.bytes);
  for (const file of plan.write) if (file !== header) await put(file);
  for (const path of plan.remove) await rm(join(root, ...path.split('/')));
  if (header !== undefined) await put(header);
}

/**
 * Liest `project.json`, `data/*.json` und `pages/*.json`; alles andere im Ordner bleibt unbeachtet. Grenzen
 * vor dem Lesen; eine Verknüpfung an einer dieser Stellen wird abgelehnt statt übergangen.
 */
export async function readProjectFolder(
  root: string,
): Promise<EcadResult<readonly ProjectJsonFile[]>> {
  const rootStats = await lstatOrNull(root);
  if (!rootStats?.isDirectory()) return invalid('jsonNotAProject');
  const paths: string[] = [];
  if ((await lstatOrNull(join(root, projectFile))) !== null) paths.push(projectFile);
  for (const directory of [dataDirectory, pagesDirectory]) {
    const stats = await lstatOrNull(join(root, directory));
    if (stats === null) continue;
    if (!stats.isDirectory()) return invalid('jsonUnknownFile', directory);
    for (const name of await readdir(join(root, directory))) {
      if (name.startsWith('.') || !name.endsWith('.json')) continue;
      paths.push(`${directory}/${name}`);
      if (paths.length > ProjectJsonLimits.maxFiles) return invalid('jsonTooLarge', directory);
    }
  }
  const files: ProjectJsonFile[] = [];
  let total = 0;
  for (const path of paths) {
    const full = join(root, ...path.split('/'));
    const stats = await lstat(full);
    if (!stats.isFile()) return invalid('jsonUnknownFile', path);
    if (stats.size > ProjectJsonLimits.maxFileBytes) return invalid('jsonTooLarge', path);
    const bytes = new Uint8Array(await readFile(full));
    total += bytes.length;
    if (bytes.length > ProjectJsonLimits.maxFileBytes || total > ProjectJsonLimits.maxTotalBytes) {
      return invalid('jsonTooLarge', path);
    }
    files.push({ path, bytes });
  }
  return ok(files);
}
