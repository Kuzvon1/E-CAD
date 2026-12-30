/**
 * Der JSON-Ordner auf der Platte (ADR 0054). Alles über `lstat`: Verknüpfungen werden weder gelesen noch
 * verfolgt. Gelöscht werden ausschließlich überholte Seitendateien dieses Formats (`pages/*.json` mit `page`
 * und `objects`) in einem Ordner mit gültiger `project.json` oder den Resten eines abgebrochenen ersten
 * Exports.
 */
import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  ImageLimits,
  ProjectJsonDataKeys,
  ProjectJsonDocumentVersion,
  ProjectJsonFormat,
  ProjectJsonLimits,
  type EcadResult,
  type ProjectJsonFile,
} from '@ecad/core/contracts';
import { writeBytesAtomic } from '../reports/reportFiles';

const { projectFile, dataDirectory, pagesDirectory, imagesDirectory } = ProjectJsonFormat;

/** Nur solche Dateien in `images/` liest und räumt der Ordner (ADR 0095). */
const ImageName = /^([0-9a-f]{64})\.(png|jpg)$/;

/** `true`: eine reguläre Datei, deren Name die Prüfsumme ihres Inhalts ist. */
async function isOwnImage(path: string, name: string): Promise<boolean> {
  const hash = ImageName.exec(name)?.[1];
  if (hash === undefined) return false;
  const stats = await lstatOrNull(path);
  if (!stats?.isFile() || stats.size > ImageLimits.maxStoredBytes) return false;
  return (
    createHash('sha256')
      .update(await readFile(path))
      .digest('hex') === hash
  );
}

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

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Inhalt einer regulären Datei als JSON; `undefined`: keine solche Datei, zu groß oder kein JSON. */
async function readJson(path: string): Promise<unknown> {
  const stats = await lstatOrNull(path);
  if (!stats?.isFile() || stats.size > ProjectJsonLimits.maxFileBytes) return undefined;
  const text = await readFile(path, 'utf8');
  try {
    return JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text) as unknown;
  } catch {
    return undefined;
  }
}

/** Seiten-ID, wenn die Datei nach ihrem Inhalt eine Seitendatei dieses Formats ist, sonst `null`. */
async function pageIdOf(path: string): Promise<string | null> {
  const value = await readJson(path);
  if (!isObject(value) || Object.keys(value).sort().join() !== 'objects,page') return null;
  const { page, objects } = value;
  return isObject(page) && typeof page['id'] === 'string' && Array.isArray(objects)
    ? page['id']
    : null;
}

/** `project.json` dieses Formats und nicht neuer als diese Version; liefert den Projektnamen. */
async function checkHeader(path: string): Promise<EcadResult<string>> {
  const header = await readJson(path);
  if (!isObject(header) || header['format'] !== ProjectJsonFormat.id) {
    return invalid('jsonForeignFolder');
  }
  const newer = (value: unknown, current: number) => typeof value !== 'number' || value > current;
  if (
    newer(header['formatVersion'], ProjectJsonFormat.version) ||
    newer(header['documentVersion'], ProjectJsonDocumentVersion)
  ) {
    return invalid('jsonTooNew', projectFile);
  }
  return ok(typeof header['name'] === 'string' ? header['name'] : '');
}

/** Temporäre Datei von `writeBytesAtomic`, die ein Abbruch liegen lassen kann. */
const LeftoverTemp = /^\..+\.\d+\.[0-9a-f-]{36}\.tmp$/;

/**
 * Rest eines abgebrochenen ersten Exports (`project.json` wird zuletzt geschrieben): nur die Ordner `data/`
 * und `pages/`, darin nichts oder nur Datendateien bekannter Namen und Seitendateien dieses Formats.
 */
async function isAbortedExport(root: string): Promise<boolean> {
  const dataNames = new Set(ProjectJsonDataKeys.map((key) => `${key}.json`));
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.isFile() && LeftoverTemp.test(entry.name)) continue;
    const isData = entry.name === dataDirectory;
    const isImages = entry.name === imagesDirectory;
    if (!entry.isDirectory() || (!isData && !isImages && entry.name !== pagesDirectory)) {
      return false;
    }
    for (const child of await readdir(join(root, entry.name), { withFileTypes: true })) {
      if (!child.isFile()) return false;
      if (LeftoverTemp.test(child.name)) continue;
      const path = join(root, entry.name, child.name);
      const ours = isImages
        ? await isOwnImage(path, child.name)
        : isData
          ? dataNames.has(child.name) && Array.isArray(await readJson(path))
          : child.name.endsWith('.json') && (await pageIdOf(path)) !== null;
      if (!ours) return false;
    }
  }
  return true;
}

export interface FolderPlan {
  /** Neue oder geänderte Dateien, `project.json` zuletzt. */
  readonly write: readonly ProjectJsonFile[];
  readonly unchangedCount: number;
  /** Überholte Seitendateien, relativ zum Ordner. */
  readonly remove: readonly string[];
  /** Vorhandene Dateien, die dabei verändert werden (Rückfrage). */
  readonly overwriteCount: number;
  /** `data/*.json` und `pages/*.json`, die nicht zum Export gehören und liegen bleiben. */
  readonly foreign: readonly string[];
  /**
   * Im Ordner liegt anscheinend ein anderes Projekt: anderer Name, oder keine seiner Seiten ist im Export.
   * Eine Projekt-ID kennt das Format nicht. `null` sonst.
   */
  readonly otherProject: { readonly previousName: string } | null;
}

/** Prüft den Zielordner und legt fest, was zu tun ist. Schreibt nichts. */
export async function planProjectFolder(
  root: string,
  files: readonly ProjectJsonFile[],
): Promise<EcadResult<FolderPlan>> {
  const rootStats = await lstatOrNull(root);
  let existing = false;
  let previousName: string | null = null;
  if (rootStats !== null) {
    if (!rootStats.isDirectory()) return invalid('jsonForeignFolder');
    if ((await readdir(root)).length > 0) {
      for (const directory of [dataDirectory, pagesDirectory, imagesDirectory]) {
        const stats = await lstatOrNull(join(root, directory));
        if (stats !== null && !stats.isDirectory()) return invalid('jsonForeignFolder', directory);
      }
      if ((await lstatOrNull(join(root, projectFile))) !== null) {
        const header = await checkHeader(join(root, projectFile));
        if (!header.ok) return header;
        previousName = header.value;
      } else if (!(await isAbortedExport(root))) {
        return invalid('jsonForeignFolder');
      }
      existing = true;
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
  const foreign: string[] = [];
  const oldPageIds: string[] = [];
  const kept = new Set(files.map((file) => file.path));
  for (const directory of existing ? [dataDirectory, pagesDirectory] : []) {
    if ((await lstatOrNull(join(root, directory))) === null) continue;
    for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
      // Andere Dateien liest der Import nicht.
      if (!entry.name.endsWith('.json') || entry.name.startsWith('.')) continue;
      const relative = `${directory}/${entry.name}`;
      const path = join(root, directory, entry.name);
      const pageId = directory === pagesDirectory && entry.isFile() ? await pageIdOf(path) : null;
      if (pageId !== null) oldPageIds.push(pageId);
      if (kept.has(relative)) continue;
      // Nur in der Schreibweise abweichend: auf Windows dieselbe Datei, sie bleibt.
      const twin = files.find((file) => file.path.toLowerCase() === relative.toLowerCase());
      if (twin !== undefined) {
        const [a, b] = await Promise.all([
          lstatOrNull(join(root, ...twin.path.split('/'))),
          lstatOrNull(path),
        ]);
        if (a !== null && a.ino === b?.ino) continue;
      }
      (pageId === null ? foreign : remove).push(relative);
    }
  }

  // Unbenutzte Bilder entfallen; fremde Dateien in `images/` bleiben unbeachtet liegen.
  if (existing && (await lstatOrNull(join(root, imagesDirectory))) !== null) {
    for (const name of await readdir(join(root, imagesDirectory))) {
      const relative = `${imagesDirectory}/${name}`;
      if (kept.has(relative) || !(await isOwnImage(join(root, imagesDirectory, name), name))) {
        continue;
      }
      remove.push(relative);
    }
  }

  const decoder = new TextDecoder();
  const newIds = new Set<unknown>(
    files
      .filter((file) => file.path.startsWith(`${pagesDirectory}/`))
      .map((file) => (JSON.parse(decoder.decode(file.bytes)) as { page?: Json }).page?.['id']),
  );
  const header = files.find((file) => file.path === projectFile);
  const newName =
    header === undefined ? null : (JSON.parse(decoder.decode(header.bytes)) as Json)['name'];
  const renamed = previousName !== null && typeof newName === 'string' && previousName !== newName;
  const unrelated = oldPageIds.length > 0 && !oldPageIds.some((id) => newIds.has(id));
  const otherProject = previousName !== null && (renamed || unrelated) ? { previousName } : null;

  return ok({
    write,
    unchangedCount,
    remove: remove.sort(),
    overwriteCount,
    foreign: foreign.sort(),
    otherProject,
  });
}

/** Schreibt jede Datei atomar (`project.json` zuletzt) und entfernt danach die überholten Seiten. */
export async function applyProjectFolder(root: string, plan: FolderPlan): Promise<void> {
  await mkdir(join(root, dataDirectory), { recursive: true });
  await mkdir(join(root, pagesDirectory), { recursive: true });
  if (plan.write.some((file) => file.path.startsWith(`${imagesDirectory}/`))) {
    await mkdir(join(root, imagesDirectory), { recursive: true });
  }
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
  const images = await lstatOrNull(join(root, imagesDirectory));
  if (images !== null) {
    if (!images.isDirectory()) return invalid('jsonUnknownFile', imagesDirectory);
    for (const name of await readdir(join(root, imagesDirectory))) {
      if (!ImageName.test(name)) continue;
      paths.push(`${imagesDirectory}/${name}`);
      if (paths.length > ProjectJsonLimits.maxFiles) {
        return invalid('jsonTooLarge', imagesDirectory);
      }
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
