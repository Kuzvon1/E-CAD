/**
 * M11-Gesamtabnahme: jede eingefrorene Projektdatei v1 bis v11 öffnen, ändern, speichern, wieder öffnen;
 * JSON-Ordner hin und zurück; der in der v10-Datei abgelegte Revisionsstand gegen den heutigen Stand.
 */
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  canonicalJson,
  compareStates,
  createDocumentEditor,
  createDocumentState,
  createPage,
  insertMacro,
  toDocumentSnapshot,
  validateMacroFile,
  type ChangeSet,
  type DocumentSnapshot,
  type DocumentState,
  type Logger,
  type ProjectDocumentSession,
  type ProjectJsonContent,
} from '@ecad/core';
import { createProjectStore } from '@ecad/db';
import { readProjectJson, writeProjectJson } from '@ecad/io';
import { readMacro } from '../macros/readMacro';
import { unpackState } from './stateArchive';

const fixtures = resolve(import.meta.dirname, '../../../../../packages/db/test/fixtures');
const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

let root: string;
const sessions: ProjectDocumentSession[] = [];
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ecad-m11-'));
});
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function value<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

async function open(path: string) {
  let n = 0;
  const opened = value(
    await createProjectStore({
      workDir: join(root, 'work'),
      appVersion: '0.0.0-test',
      logger: silent,
      clock: () => new Date('2026-12-28T00:00:00.000Z'),
      generateId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    }).open(path),
  );
  sessions.push(opened.session);
  return opened;
}

const stateOf = (snapshot: DocumentSnapshot): DocumentState => value(createDocumentState(snapshot));

/** Inhalt ohne Sitzungsdaten, in der Ordnung des Modells. */
const content = (snapshot: DocumentSnapshot): string =>
  canonicalJson(toDocumentSnapshot(stateOf(snapshot), '', 0));

function addPage(snapshot: DocumentSnapshot): ChangeSet {
  let n = 0;
  const editor = createDocumentEditor(stateOf(snapshot), {
    generateId: () => `00000000-0000-4000-8000-9${String(++n).padStart(11, '0')}`,
    now: () => 0,
  });
  return value(
    editor.execute(createPage({ title: 'Prüfung Übergabe', kind: 'fluid', number: 4711 })),
  );
}

describe('M11 Gesamtabnahme: ältere Projekte', () => {
  it.each(Array.from({ length: 11 }, (_, i) => i + 1))(
    'v%i: öffnen, ändern, speichern, wieder öffnen; JSON-Ordner',
    async (version) => {
      const path = join(root, 'p.ecad');
      await copyFile(join(fixtures, `schema-v${String(version)}.ecad`), path);
      const original = await readFile(path);
      const { session, migration } = await open(path);
      expect(migration?.fromVersion ?? 11).toBe(version);
      const before = value(await session.loadDocument());
      value(
        await session.applyChanges({
          sessionId: session.sessionId,
          baseRevision: session.getRevision(),
          changeSet: addPage(before),
          label: { key: 'commands.createPage' },
        }),
      );
      const edited = value(await session.loadDocument());
      expect(edited.pages.length).toBe(before.pages.length + 1);
      const saved = value(await session.save());
      if (version < 11) {
        expect(await readFile(saved.backupPath ?? '')).toEqual(original);
      }
      await session.close();
      sessions.length = 0;

      const again = await open(path);
      expect(again.migration).toBeNull();
      const reopened = value(await again.session.loadDocument());
      expect(content(reopened)).toBe(content(edited));

      const json: ProjectJsonContent = { name: 'P', description: 'Ü', snapshot: reopened };
      const files = value(writeProjectJson(json));
      const read = value(readProjectJson(files));
      expect(content(read.snapshot)).toBe(content(reopened));
      expect(value(writeProjectJson(read))).toEqual(files);
    },
  );

  it('ein in Stand 10 abgelegter Revisionsstand: kein Unterschied zum migrierten Projekt', async () => {
    const path = join(root, 'p.ecad');
    await copyFile(join(fixtures, 'schema-v10.ecad'), path);
    const { session } = await open(path);
    // Die Fixture verweist nur auf Platzhalterbytes; der Stand wird gepackt, wie M10 ihn abgelegt hat.
    const snapshot = JSON.parse(
      await readFile(join(fixtures, 'schema-v10.snapshot.json'), 'utf8'),
    ) as DocumentSnapshot;
    const json = canonicalJson({
      documentVersion: 10,
      content: { name: 'P', description: '', snapshot },
    });
    const unpacked = value(
      unpackState({
        packed: new Uint8Array(gzipSync(json)),
        checksum: createHash('sha256').update(json, 'utf8').digest('hex'),
      }),
    );
    const before = stateOf((JSON.parse(unpacked.contentJson) as ProjectJsonContent).snapshot);
    const current = stateOf(value(await session.loadDocument()));
    expect(compareStates(before, current).changes).toEqual([]);
    expect(compareStates(before, current).pages).toEqual([]);

    const editor = createDocumentEditor(current, {
      generateId: () => '00000000-0000-4000-8000-900000000001',
      now: () => 0,
    });
    value(editor.execute(createPage({ title: 'Neu', kind: 'singleLine', number: 4711 })));
    const after = compareStates(before, editor.getState());
    expect(after.changes).toHaveLength(1);
    expect(after.pages).toHaveLength(1);
  });

  it('Makro in ein migriertes Projekt zweimal einfügen, speichern, wieder öffnen', async () => {
    const path = join(root, 'p.ecad');
    await copyFile(join(fixtures, 'schema-v10.ecad'), path);
    const { session } = await open(path);
    const bytes = await readFile(
      resolve(fixtures, '../../../core/test/fixtures/m11/macros/motorabgang.ecadmacro.json'),
    );
    const { macro } = value(readMacro({ bytes, unknownFields: 'reject' }, validateMacroFile));
    let n = 0;
    const editor = createDocumentEditor(stateOf(value(await session.loadDocument())), {
      generateId: () => `00000000-0000-4000-8000-9${String(++n).padStart(11, '0')}`,
      now: () => 0,
    });
    const changeSets = [
      value(editor.execute(createPage({ title: 'Ziel', kind: 'schematic', number: 4711 }))),
    ];
    const targetPageId = changeSets[0]?.changes[0]?.id ?? '';
    for (const x of [0, 20_000]) {
      const position = { x: macro.content.anchor.x + x, y: macro.content.anchor.y };
      changeSets.push(
        value(editor.execute(insertMacro(macro, { targetPageId, position, values: {} }))),
      );
    }
    for (const changeSet of changeSets) {
      value(
        await session.applyChanges({
          sessionId: session.sessionId,
          baseRevision: session.getRevision(),
          changeSet,
          label: { key: 'commands.createPage' },
        }),
      );
    }
    value(await session.save());
    await session.close();
    sessions.length = 0;
    const again = await open(path);
    const reopened = value(await again.session.loadDocument());
    expect(content(reopened)).toBe(content(toDocumentSnapshot(editor.getState(), '', 0)));
  });
});
