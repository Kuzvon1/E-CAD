import { createHash } from 'node:crypto';
import { copyFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  canonicalJson,
  invertChangeSet,
  type ArchivedStateInfo,
  type ChangeSet,
  type DocumentSnapshot,
  type EcadResult,
  type ProjectDocumentSession,
  type Revision,
} from '@ecad/core';
import { createProjectStore } from '../src/index';
import { makeTempDir, removeDir, storeOptions } from './helpers';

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
const reason = <T>(r: EcadResult<T>): unknown => (r.ok ? 'ok' : r.error.params?.['reason']);

const store = () => createProjectStore(storeOptions(root));

async function create(): Promise<ProjectDocumentSession> {
  const session = must(await store().createNew({ name: 'Stände' }));
  openSessions.push(session);
  return session;
}

async function open(path: string): Promise<ProjectDocumentSession> {
  const { session } = must(await store().open(path));
  openSessions.push(session);
  return session;
}

const loaded = async (s: ProjectDocumentSession): Promise<DocumentSnapshot> =>
  must(await s.loadDocument());

async function apply(s: ProjectDocumentSession, changeSet: ChangeSet): Promise<void> {
  must(
    await s.applyChanges({
      sessionId: s.sessionId,
      baseRevision: s.getRevision(),
      changeSet,
    }),
  );
}

/** Ein Stand, wie ihn der Worker packt. */
async function pack(s: ProjectDocumentSession) {
  const json = canonicalJson({ documentVersion: 10, content: await loaded(s) });
  const packed = new Uint8Array(gzipSync(json));
  const info: ArchivedStateInfo = {
    checksum: createHash('sha256').update(json, 'utf8').digest('hex'),
    documentVersion: 10,
    byteLength: packed.byteLength,
    createdAt: '2026-12-23T10:00:00.000Z',
  };
  return { info, packed };
}

function release(checksum: string): ChangeSet {
  const after: Revision = {
    id: '00000000-0000-4000-8000-0000000000aa',
    label: 'A',
    sortIndex: 0,
    status: 'released',
    description: 'Erstausgabe',
    createdBy: '',
    createdOn: '2026-12-23',
    checkedBy: '',
    checkedOn: '',
    releasedBy: '',
    releasedOn: '2026-12-23',
    pages: [],
    stateChecksum: checksum,
  };
  return { changes: [{ kind: 'revision', id: after.id, before: null, after }] };
}

async function saved(): Promise<{ path: string; info: ArchivedStateInfo; packed: Uint8Array }> {
  const session = await create();
  const state = await pack(session);
  must(await session.putState(state.info, state.packed));
  await apply(session, release(state.info.checksum));
  const path = join(root, 'p.ecad');
  must(await session.saveAs(path));
  await session.close();
  return { path, ...state };
}

function tamper(path: string, sql: string): void {
  const db = new DatabaseSync(path);
  db.exec(sql);
  db.close();
}

describe('Stände (M10 Abnahme 4)', () => {
  it('ablegen, Undo, Redo, speichern, öffnen: derselbe Stand, Bytes unverändert', async () => {
    const session = await create();
    const { info, packed } = await pack(session);
    must(await session.putState(info, packed));
    expect(session.isDirty()).toBe(true);
    must(await session.putState(info, packed));
    expect(must(await session.listStates())).toEqual([info]);
    const change = release(info.checksum);
    await apply(session, change);
    await apply(session, invertChangeSet(change));
    const path = join(root, 'p.ecad');
    // Gespeichert, während nur der Undo-Verlauf auf den Stand zeigt: er bleibt in der Sitzung.
    must(await session.saveAs(path));
    expect(must(await session.listStates())).toEqual([info]);
    await apply(session, change);
    must(await session.save());
    await session.close();
    const again = await open(path);
    expect(again.isDirty()).toBe(false);
    const got = must(await again.getState(info.checksum));
    expect(got.info).toEqual(info);
    expect(got.packed).toEqual(packed);
  });

  it('Stand ohne Verweis wird erst beim Öffnen entfernt, die Datei bleibt dabei unberührt', async () => {
    const session = await create();
    const { info, packed } = await pack(session);
    must(await session.putState(info, packed));
    const path = join(root, 'p.ecad');
    must(await session.saveAs(path));
    expect(must(await session.listStates())).toHaveLength(1);
    await session.close();
    const bytes = await readFile(path);
    const again = await open(path);
    expect(must(await again.listStates())).toEqual([]);
    expect(reason(await again.getState(info.checksum))).toBe('stateMissing');
    expect(await readFile(path)).toEqual(bytes);
  });

  it('fehlender Stand: Fehlerwert, Projekt öffnet trotzdem und speichert', async () => {
    const { path, info } = await saved();
    tamper(path, 'DELETE FROM revision_state');
    const session = await open(path);
    expect((await loaded(session)).revisions).toHaveLength(1);
    expect(reason(await session.getState(info.checksum))).toBe('stateMissing');
    must(await session.save());
  });

  it.each([
    ['leer', "UPDATE revision_state SET data = x''"],
    ['Modellstand zu neu', 'UPDATE revision_state SET document_version = 99'],
    ['Zeit unlesbar', "UPDATE revision_state SET created_at = 'gestern'"],
  ])('beschädigter Stand (%s): Fehlerwert, Projekt öffnet trotzdem', async (_name, sql) => {
    const { path, info } = await saved();
    tamper(path, sql);
    const session = await open(path);
    expect((await loaded(session)).revisions).toHaveLength(1);
    expect(reason(await session.getState(info.checksum))).toBe('stateInvalid');
  });

  it('abgeschnittener Stand kommt unverändert zurück; die Prüfsumme deckt ihn auf', async () => {
    const { path, info } = await saved();
    tamper(path, 'UPDATE revision_state SET data = substr(data, 1, 20)');
    const session = await open(path);
    await loaded(session);
    const got = must(await session.getState(info.checksum));
    expect(got.packed.byteLength).toBe(20);
    expect(got.info.byteLength).toBe(20);
  });

  it('Form und Grenzen: nichts abgelegt, nicht dirty', async () => {
    const session = await create();
    must(await session.saveAs(join(root, 'p.ecad')));
    const { info, packed } = await pack(session);
    const bad: [Partial<ArchivedStateInfo>, Uint8Array?][] = [
      [{ checksum: 'abc' }],
      [{ documentVersion: 8 }],
      [{ documentVersion: 11 }],
      [{ createdAt: '' }],
      [{ byteLength: info.byteLength + 1 }],
      [{ byteLength: 0 }, new Uint8Array()],
    ];
    for (const [patch, data] of bad) {
      expect(reason(await session.putState({ ...info, ...patch }, data ?? packed))).toBe(
        'stateInvalid',
      );
    }
    expect(must(await session.listStates())).toEqual([]);
    expect(session.isDirty()).toBe(false);
  });

  it('deleteStates: Stände freigegebener Revisionen bleiben, alle oder keinen', async () => {
    const session = await create();
    const used = await pack(session);
    must(await session.putState(used.info, used.packed));
    const free = { ...used.info, checksum: 'b'.repeat(64) };
    must(await session.putState(free, used.packed));
    await apply(session, release(used.info.checksum));
    expect(reason(await session.deleteStates([free.checksum, used.info.checksum]))).toBe(
      'stateInUse',
    );
    expect(must(await session.listStates())).toHaveLength(2);
    must(await session.deleteStates([free.checksum, 'c'.repeat(64)]));
    expect(must(await session.listStates())).toEqual([used.info]);
  });

  it('die eingefrorene v10-Fixture behält ihren verwiesenen Stand', async () => {
    const path = join(root, 'v10.ecad');
    await copyFile(join(fixtures, 'schema-v10.ecad'), path);
    const session = await open(path);
    expect(must(await session.listStates())).toHaveLength(1);
  });
});
