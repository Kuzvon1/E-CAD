/**
 * JSON-Ordner lesen (Contract `ReadProjectJson`). Die Dateien sind nicht vertrauenswürdig: strenge Pfade,
 * Grenzen vor dem Parsen, `__proto__` abgelehnt, Form und Verweise prüft core. Nie eine Ausnahme.
 */
import type {
  DocumentSnapshot,
  ImageAsset,
  ImageRef,
  ProjectJsonDataKey,
  ProjectJsonFile,
  ReadProjectJson,
} from '@ecad/core';
import {
  ProjectJsonDataKeys,
  ProjectJsonDocumentVersion,
  ProjectJsonFormat,
  ProjectJsonLimits as L,
  OldestProjectJsonDocumentVersion,
  createDocumentState,
  ImageLimits,
  collectImageRefs,
  sha256Hex,
  sniffImageFormat,
  toDocumentSnapshot,
} from '@ecad/core';
import { fail, guarded } from '../import/failure';
import { decodeUtf8Strict } from '../import/text';
import { allowedMissingFiles, upgradeProjectContent } from './upgrade';

const DataPaths = new Map<string, ProjectJsonDataKey>(
  ProjectJsonDataKeys.map((key) => [`${ProjectJsonFormat.dataDirectory}/${key}.json`, key]),
);
/** Ein Name ohne Trennzeichen, Laufwerk oder Steuerzeichen, nicht mit Punkt beginnend. */
// eslint-disable-next-line no-control-regex
const PagePath = /^pages\/[^./\\:\u0000-\u001f][^/\\:\u0000-\u001f]*\.json$/;
const ImagePath = /^images\/([0-9a-f]{64})\.(png|jpg)$/;
const MergeMarker = /^(?:<{7}|>{7})(?: |\r?$)/m;

/** Erster Stand, dessen Ordner Bilder enthält. */
const FirstImageVersion = 13;

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function invalid(file: string, detail: string): never {
  fail('jsonInvalid', detail, { file });
}

/** Verschachtelung außerhalb von Zeichenketten, ohne zu parsen. */
function checkDepth(text: string, file: string): void {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i++;
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) {
      inString = true;
    } else if (c === 0x5b || c === 0x7b) {
      if (++depth > L.maxDepth) invalid(file, 'JSON nesting is too deep');
    } else if (c === 0x5d || c === 0x7d) {
      depth--;
    }
  }
}

/** Nach `checkDepth` ist die Tiefe begrenzt, Rekursion ist sicher. */
function checkValues(value: unknown, file: string): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) invalid(file, 'number is out of range');
  } else if (Array.isArray(value)) {
    for (const item of value) checkValues(item, file);
  } else if (isObject(value)) {
    for (const key of Object.keys(value)) {
      if (key === '__proto__') invalid(file, 'key __proto__ is not allowed');
      checkValues(value[key], file);
    }
  }
}

function parse(file: ProjectJsonFile): unknown {
  const { path, bytes } = file;
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const text = decodeUtf8Strict(bytes, bom ? 3 : 0);
  if (text === null) invalid(path, 'file is not valid UTF-8');
  // Eine Marke am Zeilenanfang kann in gültigem JSON nicht vorkommen.
  if (MergeMarker.test(text)) {
    fail('jsonMergeConflict', 'file contains merge conflict markers', { file: path });
  }
  checkDepth(text, path);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    invalid(path, 'file is not valid JSON');
  }
  checkValues(value, path);
  return value;
}

function exactKeys(value: unknown, keys: readonly string[], file: string): Json {
  if (!isObject(value)) invalid(file, 'object expected');
  const present = Object.keys(value);
  if (present.length !== keys.length || !keys.every((k) => present.includes(k))) {
    invalid(file, `expected exactly the keys ${keys.join(', ')}`);
  }
  return value;
}

/** Array von Objekten mit eindeutiger `id`; merkt sich die Datei je ID für Fehlermeldungen. */
function entities(value: unknown, file: string, ids: Map<string, string>): Json[] {
  if (!Array.isArray(value)) invalid(file, 'array expected');
  return value.map((item: unknown) => entity(item, file, ids));
}

function entity(value: unknown, file: string, ids: Map<string, string>): Json {
  if (!isObject(value) || typeof value['id'] !== 'string') invalid(file, 'entity without id');
  if (ids.has(value['id'])) invalid(file, 'duplicate id');
  ids.set(value['id'], file);
  return value;
}

function checkPaths(files: readonly ProjectJsonFile[]): Map<string, ProjectJsonFile> {
  const tooLarge = (file: string): never =>
    fail('jsonTooLarge', 'folder exceeds ProjectJsonLimits', { file });
  if (files.length > L.maxFiles) tooLarge('');
  let total = 0;
  const byPath = new Map<string, ProjectJsonFile>();
  const folded = new Set<string>();
  for (const file of files) {
    const { path } = file;
    if (
      path !== ProjectJsonFormat.projectFile &&
      !DataPaths.has(path) &&
      !PagePath.test(path) &&
      !ImagePath.test(path)
    ) {
      fail('jsonUnknownFile', 'unexpected file in project folder', { file: path.slice(0, 200) });
    }
    if (folded.has(path.toLowerCase())) invalid(path, 'duplicate path');
    folded.add(path.toLowerCase());
    total += file.bytes.length;
    if (file.bytes.length > L.maxFileBytes || total > L.maxTotalBytes) tooLarge(path);
    byPath.set(path, file);
  }
  return byPath;
}

function readHeader(file: ProjectJsonFile): Json {
  const value = parse(file);
  if (!isObject(value) || value['format'] !== ProjectJsonFormat.id) {
    fail('jsonNotAProject', 'project.json is not an ECAD Studio project', { file: file.path });
  }
  for (const [key, current, oldest] of [
    ['formatVersion', ProjectJsonFormat.version, ProjectJsonFormat.version],
    ['documentVersion', ProjectJsonDocumentVersion, OldestProjectJsonDocumentVersion],
  ] as const) {
    const version = value[key];
    if (typeof version !== 'number' || !Number.isInteger(version)) {
      invalid(file.path, `${key} is not an integer`);
    }
    if (version > current) fail('jsonTooNew', `${key} is newer`, { file: file.path, version });
    if (version < oldest) fail('jsonTooOld', `${key} is older`, { file: file.path, version });
  }
  const header = exactKeys(
    value,
    ['format', 'formatVersion', 'documentVersion', 'name', 'description', 'settings', 'properties'],
    file.path,
  );
  if (typeof header['name'] !== 'string' || typeof header['description'] !== 'string') {
    invalid(file.path, 'name and description must be strings');
  }
  if (!isObject(header['settings']) || !Array.isArray(header['properties'])) {
    invalid(file.path, 'settings or properties have the wrong form');
  }
  return header;
}

/** Bilder des Ordners, zu den Verweisen geordnet; jede Datei muss zu ihrem Namen passen. */
function readImages(
  byPath: ReadonlyMap<string, ProjectJsonFile>,
  documentVersion: number,
  refs: readonly ImageRef[],
): ImageAsset[] {
  const found = new Map<string, { path: string; bytes: Uint8Array }>();
  for (const [path, file] of byPath) {
    const match = ImagePath.exec(path);
    if (match === null) continue;
    if (documentVersion < FirstImageVersion) {
      fail('jsonUnknownFile', 'file of a newer version', { file: path });
    }
    const [, hash = '', extension] = match;
    const format = extension === 'png' ? 'png' : 'jpeg';
    if (
      file.bytes.length > ImageLimits.maxStoredBytes ||
      sniffImageFormat(file.bytes) !== format ||
      sha256Hex(file.bytes) !== hash
    ) {
      invalid(path, 'image does not match its name');
    }
    found.set(`${hash}.${format}`, { path, bytes: file.bytes });
  }
  if (refs.length > ImageLimits.maxImages) {
    fail('jsonTooLarge', 'too many images', { file: ProjectJsonFormat.imagesDirectory });
  }
  let total = 0;
  return refs.map((ref) => {
    const file = found.get(`${ref.hash}.${ref.format}`);
    if (file === undefined) {
      const name = `${ref.hash}.${ref.format === 'png' ? 'png' : 'jpg'}`;
      fail('jsonMissingFile', 'image file is missing', {
        file: `${ProjectJsonFormat.imagesDirectory}/${name}`,
      });
    }
    total += file.bytes.length;
    if (total > ImageLimits.maxTotalBytes) {
      fail('jsonTooLarge', 'images exceed ImageLimits', { file: file.path });
    }
    return { ref, bytes: file.bytes };
  });
}

export const readProjectJson: ReadProjectJson = (files) =>
  guarded(() => {
    const byPath = checkPaths(files);
    const projectFile = byPath.get(ProjectJsonFormat.projectFile);
    if (projectFile === undefined) fail('jsonNotAProject', 'project.json is missing');
    const header = readHeader(projectFile);
    const documentVersion = header['documentVersion'] as number;
    // Die Dateien neuerer Arten gehören nicht in einen älteren Ordner (Reste eines anderen Exports).
    const missingAllowed = new Set(allowedMissingFiles(documentVersion, files));

    const ids = new Map<string, string>();
    const data: Record<string, Json[]> = {};
    for (const [path, key] of DataPaths) {
      const file = byPath.get(path);
      if (missingAllowed.has(path)) {
        if (file !== undefined) {
          fail('jsonUnknownFile', 'file of a newer version', { file: path });
        }
        continue;
      }
      if (file === undefined) fail('jsonMissingFile', 'data file is missing', { file: path });
      data[key] = entities(parse(file), path, ids);
    }
    const pages: Json[] = [];
    const pageObjects: Json[] = [];
    for (const path of [...byPath.keys()].sort()) {
      const file = byPath.get(path);
      if (file === undefined || !PagePath.test(path)) continue;
      const content = exactKeys(parse(file), ['page', 'objects'], path);
      const page = entity(content['page'], path, ids);
      pages.push(page);
      for (const object of entities(content['objects'], path, ids)) {
        if (object['pageId'] !== page['id']) invalid(path, 'object belongs to another page');
        pageObjects.push(object);
      }
    }

    // Form und Verweise prüft core; erst danach gelten die Typen.
    const upgraded = upgradeProjectContent(documentVersion, {
      ...data,
      sessionId: '',
      revision: 0,
      settings: header['settings'],
      properties: header['properties'],
      pages,
      pageObjects,
    });
    if (!upgraded.ok) {
      const reason = upgraded.error.params?.['reason'];
      fail('jsonInvalid', upgraded.error.detail ?? String(reason), {
        file: ProjectJsonFormat.projectFile,
      });
    }
    const snapshot = upgraded.value as unknown as DocumentSnapshot;
    let state;
    try {
      state = createDocumentState(snapshot);
    } catch {
      invalid('', 'document model is invalid');
    }
    if (!state.ok) {
      const params = state.error.params ?? {};
      const file =
        Object.values(params)
          .map((v) => ids.get(String(v)))
          .find((f) => f !== undefined) ?? '';
      fail('jsonInvalid', state.error.detail ?? 'document model is invalid', {
        file,
        ...(typeof params['reason'] === 'string' ? { cause: params['reason'] } : {}),
        ...(typeof params['field'] === 'string' ? { field: params['field'] } : {}),
      });
    }
    const restored = toDocumentSnapshot(state.value, '', 0);
    const images = readImages(
      byPath,
      documentVersion,
      collectImageRefs({
        pageObjects: restored.pageObjects,
        titleBlockTemplates: restored.titleBlockTemplates,
      }),
    );
    return {
      name: header['name'] as string,
      description: header['description'] as string,
      snapshot: restored,
      // Ohne Bilder bleibt das Ergebnis wie vor M15.
      ...(images.length === 0 ? {} : { images }),
    };
  });
