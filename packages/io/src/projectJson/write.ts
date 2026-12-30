/** Projekt als JSON-Dateien (Contract `WriteProjectJson`, ADR 0054): deterministisch, nur Gespeichertes. */
import type {
  EntityId,
  ImageRef,
  Page,
  PageObject,
  ProjectJsonFile,
  StructureNode,
  WriteProjectJson,
} from '@ecad/core';
import {
  ProjectJsonDataKeys,
  ProjectJsonDocumentVersion,
  ProjectJsonFormat,
  ProjectJsonLimits as L,
  StructureLimits,
  collectImageRefs,
  ecadError,
  err,
  ok,
} from '@ecad/core';
import { encodeUtf8 } from '../bytes';
import { JsonFormatError, formatJson } from './format';

export const HeaderKeys = ['format', 'formatVersion', 'documentVersion'] as const;

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byId = <T extends { readonly id: string }>(items: readonly T[]): T[] =>
  [...items].sort((a, b) => compare(a.id, b.id));

/** Nur Zeichen, die in jedem Dateisystem gehen (Codes und IDs sind das schon). */
const safe = (text: string): string => text.replace(/[^A-Za-z0-9_-]/g, '');

/** Codes eines Strukturpfads von oben nach unten. */
function codes(nodes: ReadonlyMap<EntityId, StructureNode>, id: EntityId | null): string[] {
  const result: string[] = [];
  let node = id === null ? undefined : nodes.get(id);
  while (node !== undefined && result.length < StructureLimits.maxDepth) {
    result.unshift(safe(node.code).slice(0, StructureLimits.codeMaxLength));
    node = node.parentId === null ? undefined : nodes.get(node.parentId);
  }
  return result;
}

/**
 * `pages/<Kennung>_<id8>.json`, z. B. `A1_S1_003_5f3a1b2c.json`. Sind die ersten acht Zeichen nicht eindeutig,
 * tragen die betroffenen Seiten die ganze ID.
 */
function pagePaths(pages: readonly Page[], nodes: ReadonlyMap<EntityId, StructureNode>) {
  const name = (page: Page, id: string): string => {
    const label = [
      ...codes(nodes, page.functionNodeId),
      ...codes(nodes, page.locationNodeId),
      String(page.number).padStart(3, '0'),
    ]
      .join('_')
      .slice(0, 100);
    return `${ProjectJsonFormat.pagesDirectory}/${safe(label)}_${safe(id)}.json`;
  };
  const uses = new Map<string, number>();
  for (const page of pages) {
    const key = name(page, page.id.slice(0, 8)).toLowerCase();
    uses.set(key, (uses.get(key) ?? 0) + 1);
  }
  return new Map(
    pages.map((page) => {
      const short = name(page, page.id.slice(0, 8));
      return [page.id, uses.get(short.toLowerCase()) === 1 ? short : name(page, page.id)];
    }),
  );
}

const imagePath = (ref: ImageRef): string =>
  `${ProjectJsonFormat.imagesDirectory}/${ref.hash}.${ref.format === 'png' ? 'png' : 'jpg'}`;

const failed = (reason: string, detail: string, file = '') =>
  err(ecadError('VALIDATION_FAILED', { reason, file }, detail));

export const writeProjectJson: WriteProjectJson = ({ name, description, snapshot, images }) => {
  const objects = new Map<EntityId, PageObject[]>(snapshot.pages.map((p) => [p.id, []]));
  for (const object of snapshot.pageObjects) {
    const list = objects.get(object.pageId);
    // Sonst ginge das Objekt beim Export verloren.
    if (list === undefined) return failed('jsonInvalid', 'page object without page');
    list.push(object);
  }

  const files: ProjectJsonFile[] = [];
  let total = 0;
  let current = '';
  const add = (path: string, value: () => string): boolean => {
    current = path;
    const bytes = encodeUtf8(value());
    total += bytes.length;
    files.push({ path, bytes });
    return bytes.length <= L.maxFileBytes && total <= L.maxTotalBytes;
  };
  try {
    let fits = add(ProjectJsonFormat.projectFile, () =>
      formatJson(
        {
          format: ProjectJsonFormat.id,
          formatVersion: ProjectJsonFormat.version,
          documentVersion: ProjectJsonDocumentVersion,
          name,
          description,
          settings: snapshot.settings,
          properties: [...snapshot.properties].sort((a, b) => compare(a.key, b.key)),
        },
        HeaderKeys,
      ),
    );
    for (const key of ProjectJsonDataKeys) {
      const items: readonly { readonly id: string }[] = snapshot[key];
      fits &&= add(`${ProjectJsonFormat.dataDirectory}/${key}.json`, () => formatJson(byId(items)));
    }
    const nodes = new Map(snapshot.structureNodes.map((n) => [n.id, n]));
    const paths = pagePaths(snapshot.pages, nodes);
    for (const page of snapshot.pages) {
      fits &&= add(paths.get(page.id) ?? '', () =>
        formatJson({ page, objects: byId(objects.get(page.id) ?? []) }),
      );
    }
    const data = new Map((images ?? []).map((a) => [a.ref.hash, a.bytes] as const));
    const refs = collectImageRefs({
      pageObjects: snapshot.pageObjects,
      titleBlockTemplates: snapshot.titleBlockTemplates,
    });
    for (const ref of refs) {
      const path = imagePath(ref);
      const bytes = data.get(ref.hash);
      if (bytes === undefined) return failed('imageMissing', 'image data is missing', path);
      current = path;
      total += bytes.length;
      files.push({ path, bytes });
      fits &&= bytes.length <= L.maxFileBytes && total <= L.maxTotalBytes;
    }
    if (!fits || files.length > L.maxFiles) {
      return failed('jsonTooLarge', 'project exceeds ProjectJsonLimits', current);
    }
  } catch (e) {
    if (e instanceof JsonFormatError) return failed('jsonInvalid', e.message, current);
    return failed('jsonTooLarge', e instanceof Error ? e.message.slice(0, 200) : 'error', current);
  }
  return ok(files.sort((a, b) => compare(a.path, b.path)));
};
