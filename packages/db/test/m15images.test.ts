/** M15 T1 Abnahme 1, 4, 6, 8 und 9: Migration 13 und Bilder in der Projektdatei (ADR 0094, 0095). */
import { createHash } from 'node:crypto';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  ImageLimits,
  canonicalJson,
  invertChangeSet,
  sha256Hex,
  type ChangeSet,
  type DocumentSnapshot,
  type EcadResult,
  type ImageAsset,
  type ImageObject,
  type ProjectDocumentSession,
  type Revision,
  type TitleBlockTemplate,
} from '@ecad/core';
import { samplePng } from '@ecad/core/test-support';
import { CURRENT_SCHEMA_VERSION, createProjectStore } from '../src/index';
import { inspectDb, makeTempDir, removeDir, storeOptions } from './helpers';

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');

let root: string;
const openSessions: ProjectDocumentSession[] = [];
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  for (const s of openSessions.splice(0)) await s.close();
  await removeDir(root);
});

function must<T>(r: EcadResult<T>): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}
const reason = (r: EcadResult<unknown>): unknown => (r.ok ? 'ok' : r.error.params?.['reason']);
const normalized = (s: DocumentSnapshot): string =>
  canonicalJson({ ...s, sessionId: '', revision: 0 });

const store = () => createProjectStore(storeOptions(root));
async function open(path: string) {
  const opened = must(await store().open(path));
  openSessions.push(opened.session);
  return opened;
}
async function create(): Promise<ProjectDocumentSession> {
  const session = must(await store().createNew({ name: 'Bilder' }));
  openSessions.push(session);
  return session;
}
const loaded = async (s: ProjectDocumentSession): Promise<DocumentSnapshot> =>
  must(await s.loadDocument());

const apply = (session: ProjectDocumentSession, changeSet: ChangeSet) =>
  session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet,
  });

async function copyFixture(name: string): Promise<string> {
  const path = join(root, 'p.ecad');
  await copyFile(join(fixtures, name), path);
  return path;
}

function sql(path: string, query: string): Record<string, unknown>[] | null {
  const db = new DatabaseSync(path);
  try {
    return db.prepare(query).all();
  } catch {
    return null;
  } finally {
    db.close();
  }
}
const storedHashes = (path: string): string[] =>
  (sql(path, 'SELECT hash FROM image_blob ORDER BY hash') ?? []).map((r) => String(r['hash']));

let ids = 0;
const uuid = (): string => `${String(++ids).padStart(8, '0')}-0000-4000-8000-000000000000`;

function imageObject(pageId: string, asset: ImageAsset): ImageObject {
  return {
    id: uuid(),
    pageId,
    layerId: BuiltinIds.layers.graphics,
    z: ids,
    kind: 'image',
    origin: { x: 1_000, y: 1_000 },
    width: 3_000,
    height: 2_000,
    quarterTurns: 0,
    mirrored: false,
    image: asset.ref,
  };
}

async function addObject(session: ProjectDocumentSession, asset: ImageAsset): Promise<ChangeSet> {
  const pageId = (await loaded(session)).pages[0]?.id ?? '';
  const object = imageObject(pageId, asset);
  const changes: ChangeSet = {
    changes: [{ kind: 'pageObject', id: object.id, before: null, after: object }],
  };
  must(await apply(session, changes));
  return changes;
}

async function templateWithImage(
  session: ProjectDocumentSession,
  asset: ImageAsset,
): Promise<ChangeSet> {
  const base = (await loaded(session)).titleBlockTemplates[0];
  if (base === undefined) throw new Error('template');
  const template: TitleBlockTemplate = {
    id: uuid(),
    name: 'Mit Logo',
    builtinKey: null,
    definition: {
      ...base.definition,
      titleBlock: {
        ...base.definition.titleBlock,
        graphics: [
          ...base.definition.titleBlock.graphics,
          {
            kind: 'image',
            origin: { x: 100, y: 100 },
            width: 1_500,
            height: 1_000,
            quarterTurns: 1,
            mirrored: true,
            image: asset.ref,
          },
        ],
      },
    },
  };
  const changes: ChangeSet = {
    changes: [{ kind: 'titleBlockTemplate', id: template.id, before: null, after: template }],
  };
  must(await apply(session, changes));
  return changes;
}

/** Revision, die den Stand nennt: Ohne sie entfernt das nächste Öffnen den Stand. */
async function releaseState(
  session: ProjectDocumentSession,
  imageHashes: readonly string[],
): Promise<void> {
  const packed = new TextEncoder().encode(`stand ${imageHashes.join(' ')}`);
  const checksum = createHash('sha256').update(packed).digest('hex');
  must(
    await session.putState(
      {
        checksum,
        documentVersion: CURRENT_SCHEMA_VERSION,
        byteLength: packed.length,
        createdAt: '2026-12-30T00:00:00.000Z',
      },
      packed,
      imageHashes,
    ),
  );
  const revision: Revision = {
    id: uuid(),
    label: `R${String(++ids)}`,
    sortIndex: ids,
    status: 'released',
    description: '',
    createdBy: '',
    createdOn: '2026-12-30',
    checkedBy: '',
    checkedOn: '',
    releasedBy: '',
    releasedOn: '2026-12-30',
    pages: [],
    stateChecksum: checksum,
  };
  must(
    await apply(session, {
      changes: [{ kind: 'revision', id: revision.id, before: null, after: revision }],
    }),
  );
}

describe('Migration 13 images (Abnahme 1 und 4)', () => {
  it.each(Array.from({ length: 12 }, (_, i) => i + 1))(
    'v%i -> 13: Sicherungskopie bytegleich, vorhandene Zeilen unverändert',
    async (version) => {
      const path = await copyFixture(`schema-v${String(version)}.ecad`);
      const original = await readFile(path);
      const tables = ['page_object', 'title_block_template', 'article', 'revision'];
      const before = new Map(tables.map((t) => [t, sql(path, `SELECT * FROM ${t} ORDER BY 1`)]));
      const { session, migration } = await open(path);
      expect(migration).toMatchObject({ fromVersion: version, toVersion: 13 });
      expect(migration?.applied.at(-1)).toEqual({ version: 13, name: 'images' });
      const first = await loaded(session);
      expect(await readFile(path)).toEqual(original);
      const saved = must(await session.save());
      expect(await readFile(saved.backupPath ?? '')).toEqual(original);
      await session.close();
      expect(inspectDb(path)).toMatchObject({ userVersion: 13, integrity: 'ok' });
      for (const [table, old] of before) {
        if (old !== null) {
          expect(sql(path, `SELECT * FROM ${table} ORDER BY 1`), table).toMatchObject(old);
        }
      }
      expect(storedHashes(path)).toEqual([]);
      const again = await open(path);
      expect(again.migration).toBeNull();
      expect(normalized(await loaded(again.session))).toBe(normalized(first));
    },
  );

  it('v12: Inhalt gleich der Snapshot-JSON', async () => {
    const { session } = await open(await copyFixture('schema-v12.ecad'));
    const expected = JSON.parse(
      await readFile(join(fixtures, 'schema-v12.snapshot.json'), 'utf8'),
    ) as DocumentSnapshot;
    expect(normalized(await loaded(session))).toBe(normalized(expected));
  });

  it('neuere Datei: klare Meldung, Datei unverändert', async () => {
    const path = await copyFixture('schema-v13.ecad');
    sql(path, 'PRAGMA user_version = 14');
    const bytes = await readFile(path);
    const r = await store().open(path);
    expect(!r.ok && r.error).toMatchObject({
      code: 'SCHEMA_TOO_NEW',
      params: { fileVersion: 14, appVersion: 13 },
    });
    expect(await readFile(path)).toEqual(bytes);
  });

  it('Fixture schema-v13 (eingefroren): zwei Bilder, Inhalt wie die Snapshot-JSON', async () => {
    const path = await copyFixture('schema-v13.ecad');
    const original = await readFile(path);
    const { session, migration } = await open(path);
    expect(migration).toBeNull();
    const expected = JSON.parse(
      await readFile(join(fixtures, 'schema-v13.snapshot.json'), 'utf8'),
    ) as DocumentSnapshot;
    expect(normalized(await loaded(session))).toBe(normalized(expected));
    const assets = [samplePng(1, 30, 20), samplePng(2, 30, 20)];
    expect(must(await session.getImages(assets.map((a) => a.ref.hash)))).toEqual(assets);
    await session.close();
    expect(await readFile(path)).toEqual(original);
  });
});

describe('Ablage (Abnahme 8 und 9)', () => {
  it('sha256 wie node:crypto, auch über einen Ausschnitt eines Puffers', () => {
    const buffer = new Uint8Array(5_000).map((_, i) => (i * 37) & 255);
    for (const [from, to] of [
      [0, 5_000],
      [3, 70],
      [129, 129],
    ] as const) {
      const part = buffer.subarray(from, to);
      expect(sha256Hex(part)).toBe(createHash('sha256').update(part).digest('hex'));
    }
  });

  it('putImages ist wiederholbar und setzt nicht dirty; getImages liefert dieselben Bytes', async () => {
    const session = await create();
    must(await session.saveAs(join(root, 'p.ecad')));
    const a = samplePng(1);
    must(await session.putImages([a]));
    must(await session.putImages([a]));
    expect(session.isDirty()).toBe(false);
    expect(session.getRevision()).toBe(0);
    expect(must(await session.getImages([a.ref.hash]))).toEqual([a]);
    expect(reason(await session.getImages([samplePng(2).ref.hash]))).toBe('imageMissing');
  });

  const good = samplePng(7);
  it.each<[string, ImageAsset]>([
    ['falsche Prüfsumme', { ...good, ref: { ...good.ref, hash: '0'.repeat(64) } }],
    ['Prüfsumme kein Hex', { ...good, ref: { ...good.ref, hash: '../x' } }],
    ['Format passt nicht', { ...good, ref: { ...good.ref, format: 'jpeg' } }],
    [
      'keine Bildsignatur',
      { ref: { ...good.ref, hash: sha256Hex(new Uint8Array(4)) }, bytes: new Uint8Array(4) },
    ],
    ['leer', { ...good, bytes: new Uint8Array(0) }],
    ['Bildpunkte 0', { ...good, ref: { ...good.ref, pixelWidth: 0 } }],
  ])('abgelehnt: %s', async (_name, asset) => {
    const session = await create();
    expect(reason(await session.putImages([samplePng(1), asset]))).toBe('imageCorrupt');
    expect(reason(await session.getImages([samplePng(1).ref.hash]))).toBe('imageMissing');
  });

  it('500 Bilder gehen, das 501. nicht', async () => {
    const session = await create();
    const many = Array.from({ length: ImageLimits.maxImages }, (_, i) => samplePng(i + 1));
    must(await session.putImages(many));
    expect(reason(await session.putImages([samplePng(9_999)]))).toBe('imageLimitReached');
    expect(reason(await session.getImages([samplePng(9_999).ref.hash]))).toBe('imageMissing');
    must(await session.putImages(many.slice(0, 2)));
  }, 60_000);

  it('Verweis ohne Daten wird abgelehnt, nichts geschrieben', async () => {
    const session = await create();
    const a = samplePng(1);
    const before = normalized(await loaded(session));
    const pageId = (await loaded(session)).pages[0]?.id ?? '';
    const object = imageObject(pageId, a);
    const change: ChangeSet = {
      changes: [{ kind: 'pageObject', id: object.id, before: null, after: object }],
    };
    expect(reason(await apply(session, change))).toBe('imageMissing');
    expect(normalized(await loaded(session))).toBe(before);
    must(await session.putImages([a]));
    const lying = { ...object, image: { ...a.ref, pixelWidth: 99 } };
    expect(
      reason(
        await apply(session, {
          changes: [{ kind: 'pageObject', id: object.id, before: null, after: lying }],
        }),
      ),
    ).toBe('imageMissing');
    must(await apply(session, change));
  });

  it('fehlen die Daten beim Laden, öffnet die Datei; Löschen und Undo gehen', async () => {
    const session = await create();
    const a = samplePng(1);
    must(await session.putImages([a]));
    const added = await addObject(session, a);
    const path = join(root, 'p.ecad');
    must(await session.saveAs(path));
    await session.close();
    sql(path, 'DELETE FROM image_blob');
    const again = await open(path);
    const before = normalized(await loaded(again.session));
    const removed = invertChangeSet(added);
    must(await apply(again.session, removed));
    must(await apply(again.session, invertChangeSet(removed)));
    expect(normalized(await loaded(again.session))).toBe(before);
    must(await again.session.save());
  });
});

describe('Aufräumen nur beim Öffnen (Abnahme 6)', () => {
  it('nach Löschen und Undo bleibt das Bild; nach Speichern und Öffnen ist es weg', async () => {
    const session = await create();
    const a = samplePng(1);
    const b = samplePng(2);
    const logo = samplePng(3);
    must(await session.putImages([a, b, logo]));
    const added = await addObject(session, a);
    must(await apply(session, invertChangeSet(added)));
    await templateWithImage(session, logo);
    const path = join(root, 'p.ecad');
    must(await session.saveAs(path));
    must(await session.getImages([a.ref.hash, b.ref.hash]));
    must(await apply(session, added));
    must(await apply(session, invertChangeSet(added)));
    must(await session.save());
    await session.close();
    const bytes = await readFile(path);
    expect(storedHashes(path)).toHaveLength(3);
    const again = await open(path);
    expect(reason(await again.session.getImages([a.ref.hash]))).toBe('imageMissing');
    expect(reason(await again.session.getImages([b.ref.hash]))).toBe('imageMissing');
    must(await again.session.getImages([logo.ref.hash]));
    // Die Datei selbst bleibt bis zum nächsten Speichern unberührt.
    expect(await readFile(path)).toEqual(bytes);
    expect(again.session.isDirty()).toBe(false);
    must(await again.session.save());
    expect(storedHashes(path)).toEqual([logo.ref.hash]);
  });

  it('ein Bild, das nur ein abgelegter Stand nennt, bleibt', async () => {
    const session = await create();
    const a = samplePng(1);
    must(await session.putImages([a]));
    await releaseState(session, [a.ref.hash]);
    const path = join(root, 'p.ecad');
    must(await session.saveAs(path));
    await session.close();
    for (let i = 0; i < 2; i++) {
      const again = await open(path);
      must(await again.session.getImages([a.ref.hash]));
      must(await again.session.save());
      await again.session.close();
    }
    // Ohne die Revision verschwinden Stand, Bildliste und Bild.
    sql(path, 'DELETE FROM revision');
    const last = await open(path);
    expect(reason(await last.session.getImages([a.ref.hash]))).toBe('imageMissing');
    must(await last.session.save());
    expect(sql(path, 'SELECT * FROM revision_state_image')).toEqual([]);
  });

  it('derselbe Stand ein zweites Mal ergänzt fehlende Einträge der Bildliste', async () => {
    const session = await create();
    const a = samplePng(1);
    must(await session.putImages([a]));
    await releaseState(session, [a.ref.hash]);
    await releaseState(session, [a.ref.hash]);
    const path = join(root, 'p.ecad');
    must(await session.saveAs(path));
    expect(sql(path, 'SELECT * FROM revision_state_image')).toHaveLength(1);
  });

  it('Wiederherstellung behält alles', async () => {
    const session = await create();
    const a = samplePng(1);
    const b = samplePng(2);
    must(await session.putImages([a, b]));
    await addObject(session, a);
    const other = store();
    const found = must(await other.listRecoverable());
    expect(found).toHaveLength(1);
    const recovered = must(await other.recover(found[0]?.sessionId ?? ''));
    openSessions.push(recovered);
    must(await recovered.getImages([a.ref.hash, b.ref.hash]));
  });

  it('„Neu aus Vorlage“: Bilder kommen mit, Bilder alter Stände nicht', async () => {
    const session = await create();
    const used = samplePng(1);
    const onlyState = samplePng(2);
    must(await session.putImages([used, onlyState]));
    await addObject(session, used);
    await releaseState(session, [onlyState.ref.hash]);
    const path = join(root, 'vorlage.ecad');
    must(await session.saveAs(path));
    await session.close();
    const bytes = await readFile(path);
    const fresh = must(await store().createFromTemplate(path, { name: 'Neu' }));
    openSessions.push(fresh);
    must(await fresh.getImages([used.ref.hash]));
    expect(reason(await fresh.getImages([onlyState.ref.hash]))).toBe('imageMissing');
    expect(await readFile(path)).toEqual(bytes);
  });
});

/** Erzeugt die Fixture (`ECAD_WRITE_FIXTURES=1`); nur vor dem ersten Veröffentlichen von Schema 13. */
describe.runIf(process.env['ECAD_WRITE_FIXTURES'] === '1')('Fixture schema-v13 schreiben', () => {
  it('schreibt schema-v13.ecad und die Snapshot-JSON', async () => {
    const path = await copyFixture('schema-v12.ecad');
    const { session } = await open(path);
    const [a, b] = [samplePng(1, 30, 20), samplePng(2, 30, 20)];
    must(await session.putImages([a, b]));
    await addObject(session, a);
    await templateWithImage(session, b);
    must(await session.save());
    const snapshot = await loaded(session);
    await session.close();
    await copyFile(path, join(fixtures, 'schema-v13.ecad'));
    await writeFile(
      join(fixtures, 'schema-v13.snapshot.json'),
      `${JSON.stringify({ ...snapshot, sessionId: '', revision: 0 }, null, 2)}\n`,
    );
  });
});
