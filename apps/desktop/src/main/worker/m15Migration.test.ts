/**
 * M15 T1 Abnahme 2, 3, 5, 7 und 9: JSON-Ordner älterer Stände gegen die migrierte `.ecad`, Export und Import mit
 * Bildern, ein von 0.14.0 abgelegter Revisionsstand, Makro- und Vorlagendatei ohne Bild bytegleich zu 0.14.0, und
 * ein Zufallstest gegen SQLite: nie ein Verweis ohne Daten.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  canonicalJson,
  collectImageRefs,
  compareStates,
  createDocumentState,
  createObjects,
  addTitleBlockTemplate,
  copyTitleBlockTemplate,
  deleteObjects,
  deleteTitleBlockTemplate,
  invertChangeSet,
  latestRevision,
  revisionCommands,
  toDocumentSnapshot,
  validateMacroFile,
  validateTitleBlockTemplateFile,
} from '@ecad/core';
import { ok } from '@ecad/core';
import {
  BuiltinIds,
  ProjectJsonDocumentVersion,
  type ChangeSet,
  type Command,
  type DocumentSnapshot,
  type DocumentState,
  type EcadResult,
  type ImageAsset,
  type Macro,
  type ProjectDocumentSession,
  type ProjectJsonContent,
  type ProjectJsonFile,
  type TitleBlockTemplateFile,
} from '@ecad/core/contracts';
import { createRng, samplePng } from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';
import { readProjectJson, writeProjectJson } from '@ecad/io';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyProjectFolder,
  planProjectFolder,
  readProjectFolder,
} from '../exchange/projectJsonFolder';
import { validateTitleBlockFile } from '../ipc/validators';
import { createLogger, createMemorySink } from '../logging/logger';
import { readMacro } from '../macros/readMacro';
import { serializeMacro } from '../macros/serialize';
import { ProjectController, type Dialogs } from '../project/ProjectController';
import { createTitleBlockFiles } from '../titleBlockFiles';
import { packState, unpackState } from './stateArchive';

const packages = resolve(import.meta.dirname, '../../../../../packages');
const fixtures = join(packages, 'db/test/fixtures');
const m15 = join(packages, 'core/test/fixtures/m15');
const logger = createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'm15' });

let root = '';
const sessions: ProjectDocumentSession[] = [];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ecad-m15-'));
});
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function value<T>(r: EcadResult<T>): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}
const stateOf = (snapshot: DocumentSnapshot): DocumentState => value(createDocumentState(snapshot));
const content = (snapshot: DocumentSnapshot): string =>
  canonicalJson(toDocumentSnapshot(stateOf(snapshot), '', 0));

const store = () => createProjectStore({ workDir: join(root, 'work'), appVersion: '0', logger });

async function openFixture(name: string): Promise<ProjectDocumentSession> {
  const path = join(root, name);
  copyFileSync(join(fixtures, name), path);
  const { session } = value(await store().open(path));
  sessions.push(session);
  return session;
}

function folder(version: number): ProjectJsonFile[] {
  const dir = join(
    packages,
    `io/test/golden/projectJson-v${String(version)}/schaltschrank.ecadjson`,
  );
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .map((path) => ({
      path: path.slice(dir.length + 1).replaceAll('\\', '/'),
      bytes: new Uint8Array(readFileSync(path)),
    }));
}

const dialogs: Dialogs = {
  confirmUnsaved: () => Promise.resolve('discard'),
  confirmOverwriteExternal: () => Promise.resolve(false),
  pickOpenPath: () => Promise.resolve(null),
  pickTemplatePath: () => Promise.resolve(null),
  pickSavePath: () => Promise.resolve(null),
  showError: () => Promise.resolve(),
};
const newController = () =>
  new ProjectController({
    store: store(),
    dialogs,
    logger,
    defaultProjectName: () => 'Neu',
    onStateChanged: () => undefined,
  });

describe('JSON-Ordner (Abnahme 2)', () => {
  it.each([9, 10, 11, 12])('Stand %i ergibt dasselbe wie die migrierte .ecad', async (version) => {
    const read = value(readProjectJson(folder(version)));
    const migrated = value(await (await openFixture('schema-v9.ecad')).loadDocument());
    expect(content(read.snapshot)).toBe(content(migrated));
  });

  it('mit Bildern: Export → Import → Export bytegleich, auch auf der Platte', async () => {
    const source = newController();
    const path = join(root, 'quelle.ecad');
    copyFileSync(join(fixtures, 'schema-v13.ecad'), path);
    value(await source.openPath(path));
    const exported = value(await source.exportContent());
    expect(exported.images).toHaveLength(2);
    const files = value(writeProjectJson(exported));

    const out = join(root, 'out.ecadjson');
    await applyProjectFolder(out, value(await planProjectFolder(out, files)));
    const images = join(out, 'images');
    expect(readdirSync(images)).toHaveLength(2);
    writeFileSync(join(images, 'logo.png'), 'meins');
    const fromDisk = value(await readProjectFolder(out));
    expect(fromDisk).toHaveLength(files.length);

    const target = newController();
    value(await target.importContent(() => Promise.resolve(readProjectJson(fromDisk))));
    const again = value(await target.exportContent());
    expect(value(writeProjectJson(again))).toEqual(files);

    // Ohne Verweis entfallen nur die eigenen Dateien in `images/`.
    const without: ProjectJsonContent = {
      name: again.name,
      description: again.description,
      snapshot: {
        ...again.snapshot,
        pageObjects: again.snapshot.pageObjects.filter((o) => o.kind !== 'image'),
        titleBlockTemplates: again.snapshot.titleBlockTemplates.filter(
          (t) => !t.definition.titleBlock.graphics.some((g) => g.kind === 'image'),
        ),
      },
    };
    const plan = value(await planProjectFolder(out, value(writeProjectJson(without))));
    expect(plan.remove.filter((p) => p.startsWith('images/'))).toHaveLength(2);
    await applyProjectFolder(out, plan);
    expect(readdirSync(images)).toEqual(['logo.png']);
    value(await source.close());
    value(await target.close());
  });

  it('abgebrochener erster Export mit Bildern wird fortgesetzt', async () => {
    const session = await openFixture('schema-v13.ecad');
    const snapshot = value(await session.loadDocument());
    const hashes = collectImageRefs(snapshot).map((r) => r.hash);
    const images = value(await session.getImages(hashes));
    const files = value(
      writeProjectJson({ name: 'P', description: '', snapshot, images: [...images] }),
    );
    const out = join(root, 'abbruch.ecadjson');
    mkdirSync(out);
    await applyProjectFolder(out, value(await planProjectFolder(out, files)));
    rmSync(join(out, 'project.json'));
    expect((await planProjectFolder(out, files)).ok).toBe(true);
    writeFileSync(join(out, 'images', 'fremd.txt'), 'x');
    expect((await planProjectFolder(out, files)).ok).toBe(false);
  });
});

/** Der Stand, den 0.14.0 aus `schema-v12.ecad` abgelegt hat. */
const stored = () => ({
  packed: new Uint8Array(readFileSync(join(fixtures, 'revision-state-v12.bin'))),
  ...(JSON.parse(readFileSync(join(fixtures, 'revision-state-v12.info.json'), 'utf8')) as {
    checksum: string;
    byteLength: number;
  }),
});

describe('abgelegter Revisionsstand 12 (Abnahme 3)', () => {
  it('Bytes gleich, lesbar und ohne Unterschied zum migrierten Projekt', async () => {
    const state = stored();
    const bytes = state.packed.slice();
    expect(state.packed.byteLength).toBe(state.byteLength);
    const current = stateOf(value(await (await openFixture('schema-v12.ecad')).loadDocument()));
    const before = stateOf(
      (JSON.parse(value(unpackState(state)).contentJson) as ProjectJsonContent).snapshot,
    );
    const same = compareStates(before, current);
    expect(same.changes).toEqual([]);
    expect(same.pages).toEqual([]);
    expect(state.packed).toEqual(bytes);
  });
});

/** Liest über den Dialogweg und schreibt wieder; liefert den geschriebenen Text. */
async function roundTripTemplate(
  path: string,
): Promise<{ file: TitleBlockTemplateFile; out: string }> {
  const out = join(root, 'vorlage.ecadframe.json');
  const stored: ImageAsset[] = [];
  const files = createTitleBlockFiles({
    images: {
      adopt: (assets) => {
        stored.push(...assets);
        return Promise.resolve(ok(null));
      },
      getImages: (hashes) =>
        Promise.resolve(ok(stored.filter((asset) => hashes.includes(asset.ref.hash)))),
    },
    dialogs: {
      pickTitleBlockImportPath: () => Promise.resolve(path),
      pickTitleBlockExportPath: () => Promise.resolve(out),
    },
    logger,
  });
  const file = value(await files.importFile());
  value(await files.exportFile(value(validateTitleBlockFile(file))));
  return { file, out: readFileSync(out, 'utf8') };
}

const macroOf = (text: string): Macro =>
  value(readMacro({ bytes: Buffer.from(text), unknownFields: 'reject' }, validateMacroFile)).macro;

describe('Makro und Vorlage (Abnahme 5 und 9)', () => {
  const macroText = readFileSync(join(m15, 'macro-v2.ecadmacro.json'), 'utf8');
  const templateText = readFileSync(join(m15, 'vorlage-v1.ecadframe.json'), 'utf8');
  const image = samplePng(5);
  const embedded = { ref: image.ref, data: Buffer.from(image.bytes).toString('base64') };

  it('ohne Bild bytegleich zu 0.14.0', async () => {
    expect(serializeMacro(macroOf(macroText))?.toString('utf8')).toBe(macroText);
    // Auch eine leere Bildliste macht daraus keine neue Fassung.
    const macro = macroOf(macroText);
    const empty = { ...macro, content: { ...macro.content, images: [] } };
    expect(serializeMacro(empty)?.toString('utf8')).toBe(macroText);
    expect((await roundTripTemplate(join(m15, 'vorlage-v1.ecadframe.json'))).out).toBe(
      templateText,
    );
  });

  const withImage = (): Macro => {
    const macro = macroOf(macroText);
    const first = macro.content.objects[0];
    if (first === undefined) throw new Error('fixture');
    const object = {
      id: '33333333-3333-4333-8333-333333333333',
      pageId: first.pageId,
      layerId: BuiltinIds.layers.graphics,
      z: 999,
      kind: 'image' as const,
      origin: { x: 100, y: 100 },
      width: 400,
      height: 300,
      quarterTurns: 0 as const,
      mirrored: false,
      image: image.ref,
    };
    return {
      ...macro,
      content: {
        ...macro.content,
        objects: [...macro.content.objects, object],
        images: [embedded],
      },
    };
  };

  it('Makro mit Bild ist Version 3 und übersteht den Rundweg', () => {
    const text = serializeMacro(withImage())?.toString('utf8') ?? '';
    expect(JSON.parse(text)).toMatchObject({ formatVersion: 3 });
    expect(serializeMacro(macroOf(text))?.toString('utf8')).toBe(text);
  });

  it.each([
    [
      'Daten fehlen',
      (f: string) => f.replace(/"images": \[[\s\S]*?\],\n {6}"objects"/, '"objects"'),
    ],
    [
      'falsche Prüfsumme',
      (f: string) => f.replace(embedded.data, `${embedded.data.slice(0, -8)}AAAAAAA=`),
    ],
    ['Version 2 mit Bild', (f: string) => f.replace('"formatVersion": 3,', '"formatVersion": 2,')],
  ])('Makro abgelehnt: %s', (_name, change) => {
    const text = serializeMacro(withImage())?.toString('utf8') ?? '';
    const changed = change(text);
    expect(changed).not.toBe(text);
    const r = readMacro(
      { bytes: Buffer.from(changed), unknownFields: 'reject' },
      validateMacroFile,
    );
    expect(!r.ok && r.error.params?.['reason']).toBe('macroInvalid');
  });

  it('Vorlage mit Bild ist Version 2; ohne passende Daten abgelehnt', async () => {
    const base = JSON.parse(templateText) as TitleBlockTemplateFile;
    const file = {
      ...base,
      formatVersion: 2,
      definition: {
        ...base.definition,
        titleBlock: {
          ...base.definition.titleBlock,
          graphics: [
            ...base.definition.titleBlock.graphics,
            {
              kind: 'image' as const,
              origin: { x: 0, y: 0 },
              width: 400,
              height: 300,
              quarterTurns: 0 as const,
              mirrored: false,
              image: image.ref,
            },
          ],
        },
      },
      images: [embedded],
    };
    const path = join(root, 'in.ecadframe.json');
    writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`);
    expect((await roundTripTemplate(path)).out).toBe(readFileSync(path, 'utf8'));
    for (const bad of [
      { ...file, formatVersion: 1 },
      { ...file, images: [] },
      { ...file, images: [embedded, embedded] },
      { ...file, images: [{ ...embedded, ref: { ...image.ref, hash: 'f'.repeat(64) } }] },
      { ...file, formatVersion: 3 },
    ]) {
      expect(validateTitleBlockTemplateFile(structuredClone(bad)).ok).toBe(false);
      expect(validateTitleBlockFile(bad).ok).toBe(false);
    }
    expect(existsSync(path)).toBe(true);
  });
});

/** Alle Verweise im Dokument und in jedem abgelegten Stand haben Daten. */
async function expectAllData(session: ProjectDocumentSession, step: string): Promise<void> {
  const refs = [...collectImageRefs(value(await session.loadDocument()))];
  for (const info of value(await session.listStates())) {
    const got = value(await session.getState(info.checksum));
    const unpacked = value(unpackState({ packed: got.packed, checksum: info.checksum }));
    refs.push(
      ...collectImageRefs((JSON.parse(unpacked.contentJson) as ProjectJsonContent).snapshot),
    );
  }
  const hashes = [...new Set(refs.map((r) => r.hash))];
  const images = await session.getImages(hashes);
  expect(images.ok, step).toBe(true);
}

describe('Zufallstest gegen SQLite (Abnahme 7)', () => {
  const assets: ImageAsset[] = Array.from({ length: 8 }, (_, i) => samplePng(100 + i));

  it.each([1, 2, 3, 4])(
    'Startwert %i: nie ein Verweis ohne Daten',
    async (seed) => {
      const rng = createRng(seed);
      const path = join(root, 'z.ecad');
      const first = value(await store().createNew({ name: 'Zufall' }));
      value(await first.saveAs(path));
      let session = first;
      sessions.push(session);
      let undo: ChangeSet[] = [];
      let redo: ChangeSet[] = [];
      let id = seed * 100_000;
      const generateId = (): string =>
        `${String(++id).padStart(8, '0')}-2222-4000-8000-000000000000`;
      const counts: Record<string, number> = {};
      const seen = (name: string) => (counts[name] = (counts[name] ?? 0) + 1);

      const apply = async (changes: ChangeSet): Promise<void> => {
        value(
          await session.applyChanges({
            sessionId: session.sessionId,
            baseRevision: session.getRevision(),
            changeSet: changes,
          }),
        );
      };
      const current = async () => stateOf(value(await session.loadDocument()));
      const run = async (command: Command): Promise<boolean> => {
        const changes = command.prepare({ state: await current(), generateId });
        if (!changes.ok) return false;
        await apply(changes.value);
        undo.push(changes.value);
        redo = [];
        return true;
      };
      const pick = <T>(list: readonly T[]): T | undefined =>
        list.length === 0 ? undefined : list[rng.int(0, list.length - 1)];

      for (let step = 0; step < 120; step++) {
        const action = rng.int(0, 9);
        const state = await current();
        const pageId = [...state.pages.keys()][0] ?? '';
        if (action <= 1) {
          const asset = pick(assets);
          if (asset === undefined) continue;
          value(await session.putImages([asset]));
          const ok = await run(
            createObjects([
              {
                kind: 'image',
                pageId,
                origin: { x: rng.int(0, 10_000), y: rng.int(0, 10_000) },
                width: 1_000,
                height: 800,
                quarterTurns: 0,
                mirrored: false,
                image: asset.ref,
              },
            ]),
          );
          if (ok) seen('create');
        } else if (action === 2) {
          const target = pick([...state.pageObjects.values()].filter((o) => o.kind === 'image'));
          if (target !== undefined && (await run(deleteObjects([target.id])))) seen('delete');
        } else if (action === 3) {
          const asset = pick(assets);
          const base = state.titleBlockTemplates.get(BuiltinIds.defaultTitleBlockTemplate);
          if (asset === undefined || base === undefined) continue;
          const own = [...state.titleBlockTemplates.values()].filter((t) => t.builtinKey === null);
          const target = pick(own);
          if (target !== undefined && rng.bool()) {
            const command = rng.bool()
              ? deleteTitleBlockTemplate(target.id)
              : copyTitleBlockTemplate(target.id, `K${String(step)}`);
            if (await run(command)) seen('template');
          } else {
            value(await session.putImages([asset]));
            const graphic = {
              kind: 'image' as const,
              origin: { x: 0, y: 0 },
              width: 500,
              height: 400,
              quarterTurns: 0 as const,
              mirrored: false,
              image: asset.ref,
            };
            const { titleBlock } = base.definition;
            await run(
              addTitleBlockTemplate(`V${String(step)}`, {
                ...base.definition,
                titleBlock: { ...titleBlock, graphics: [...titleBlock.graphics, graphic] },
              }),
            );
            seen('template');
          }
        } else if (action === 4) {
          const changes = undo.pop();
          if (changes === undefined) continue;
          await apply(invertChangeSet(changes));
          redo.push(changes);
          seen('undo');
        } else if (action === 5) {
          const changes = redo.pop();
          if (changes === undefined) continue;
          await apply(changes);
          undo.push(changes);
          seen('redo');
        } else if (action === 6 || action === 7) {
          // Freigeben: Stand packen, ablegen, Revision darauf zeigen lassen.
          const last = latestRevision(state);
          if (last === null || last.status === 'released') {
            await run(
              revisionCommands.openRevision({
                label: `R${String(step)}`,
                description: '',
                createdBy: '',
                createdOn: '2026-12-30',
              }),
            );
          }
          const open = latestRevision(await current());
          if (open === null) continue;
          const packed = value(
            await session.withWorkCopy((workCopyPath) =>
              Promise.resolve(
                packState({ workCopyPath, documentVersion: ProjectJsonDocumentVersion }),
              ),
            ),
          );
          value(
            await session.putState(
              {
                checksum: packed.checksum,
                documentVersion: ProjectJsonDocumentVersion,
                byteLength: packed.packed.byteLength,
                createdAt: '2026-12-30T00:00:00.000Z',
              },
              packed.packed,
              packed.imageHashes,
            ),
          );
          const released = await run(
            revisionCommands.releaseRevision(open.id, {
              releasedBy: '',
              releasedOn: '2026-12-30',
              pages: [],
              stateChecksum: packed.checksum,
            }),
          );
          if (released) seen('release');
        } else {
          // Speichern und neu öffnen: Der Undo-Verlauf ist danach leer, erst jetzt wird aufgeräumt.
          value(await session.save());
          await session.close();
          session = value(await store().open(path)).session;
          sessions.push(session);
          undo = [];
          redo = [];
          seen('reopen');
        }
        await expectAllData(session, `Schritt ${String(step)}, Aktion ${String(action)}`);
      }
      for (const name of ['create', 'delete', 'template', 'undo', 'release', 'reopen']) {
        expect(counts[name] ?? 0, name).toBeGreaterThan(0);
      }
    },
    120_000,
  );
});

describe('Stand mit Bildern', () => {
  it('packen und entpacken nennt dieselben Bilder', async () => {
    const session = await openFixture('schema-v13.ecad');
    const packed = value(
      await session.withWorkCopy((workCopyPath) =>
        Promise.resolve(packState({ workCopyPath, documentVersion: ProjectJsonDocumentVersion })),
      ),
    );
    expect(packed.imageHashes).toEqual(
      [samplePng(1, 30, 20), samplePng(2, 30, 20)].map((a) => a.ref.hash).sort(),
    );
    const unpacked = value(unpackState(packed));
    const { snapshot } = JSON.parse(unpacked.contentJson) as ProjectJsonContent;
    expect(collectImageRefs(snapshot).map((r) => r.hash)).toEqual(packed.imageHashes);
  });
});
