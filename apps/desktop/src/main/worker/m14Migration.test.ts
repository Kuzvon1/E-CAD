/**
 * M14 T1 Abnahme 2, 3, 5 und 7: JSON-Ordner älterer Stände gegen die migrierte `.ecad`, ein von 0.13.0 abgelegter
 * Revisionsstand, Meldungen zu neueren Dateien, Funktionen auf allen Wegen.
 */
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  applyChangeSet,
  canonicalJson,
  compareStates,
  computeConnectivity,
  createDeviceDesignationFormatter,
  createDocumentState,
  runRuleCheck,
  toDocumentSnapshot,
  validateMacroFile,
} from '@ecad/core';
import {
  ProjectJsonDocumentVersion,
  type DocumentSnapshot,
  type DocumentState,
  type EcadError,
  type EcadResult,
  type ProjectDocumentSession,
  type ProjectJsonContent,
  type ProjectJsonFile,
} from '@ecad/core/contracts';
import { buildArticleFunctionChanges, sampleFunctions } from '@ecad/core/test-support';
import { createArticleLibraryStore, createProjectStore } from '@ecad/db';
import { readProjectJson, writeProjectJson } from '@ecad/io';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { describeError } from '../../renderer/errors';
import { createI18n } from '../../shared/i18n/index';
import { createArticleLibraryService } from '../articles/articleLibraryService';
import { createLogger, createMemorySink } from '../logging/logger';
import { readMacro } from '../macros/readMacro';
import { packState, unpackState } from './stateArchive';

const packages = resolve(import.meta.dirname, '../../../../../packages');
const fixtures = join(packages, 'db/test/fixtures');
const logger = createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'm14' });

let root = '';
const sessions: ProjectDocumentSession[] = [];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ecad-m14-'));
});
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function value<T>(r: EcadResult<T>): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}
const failure = (r: EcadResult<unknown>): EcadError => {
  if (r.ok) throw new Error('expected an error');
  return r.error;
};
const stateOf = (snapshot: DocumentSnapshot): DocumentState => value(createDocumentState(snapshot));
const content = (snapshot: DocumentSnapshot): string =>
  canonicalJson(toDocumentSnapshot(stateOf(snapshot), '', 0));

async function migrated(name: string): Promise<DocumentSnapshot> {
  const path = join(root, name);
  copyFileSync(join(fixtures, name), path);
  const store = createProjectStore({ workDir: join(root, 'work'), appVersion: '0', logger });
  const { session } = value(await store.open(path));
  sessions.push(session);
  return value(await session.loadDocument());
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

/** Der Stand, den 0.13.0 aus `schema-v11.ecad` abgelegt hat. */
const stored = () => ({
  packed: new Uint8Array(readFileSync(join(fixtures, 'revision-state-v11.bin'))),
  ...(JSON.parse(readFileSync(join(fixtures, 'revision-state-v11.info.json'), 'utf8')) as {
    checksum: string;
    byteLength: number;
  }),
});
const unpacked = (input: { packed: Uint8Array; checksum: string }): DocumentSnapshot =>
  (JSON.parse(value(unpackState(input)).contentJson) as ProjectJsonContent).snapshot;

describe('JSON-Ordner älterer Stände (Abnahme 2)', () => {
  it.each([9, 10, 11])('Stand %i ergibt dasselbe wie die migrierte .ecad', async (version) => {
    // Der Beispielschrank ist genau der Inhalt von `schema-v9.ecad`.
    const read = value(readProjectJson(folder(version)));
    expect(content(read.snapshot)).toBe(content(await migrated('schema-v9.ecad')));
  });
});

describe('abgelegter Revisionsstand 11 (Abnahme 3)', () => {
  it('vergleichbar mit dem laufenden Projekt, kein Befund durch die Migration, Bytes gleich', async () => {
    const state = stored();
    const bytes = state.packed.slice();
    expect(state.packed.byteLength).toBe(state.byteLength);
    const current = stateOf(await migrated('schema-v11.ecad'));
    const before = stateOf(unpacked(state));
    const same = compareStates(before, current);
    // Der Stand enthält die Revisionen selbst nicht; sie zählen im Vergleich nicht mit.
    expect(same.changes).toEqual([]);
    expect(same.pages).toEqual([]);
    expect(state.packed).toEqual(bytes);

    const changed = value(applyChangeSet(current, buildArticleFunctionChanges(current)));
    const fields = compareStates(before, changed).changes.flatMap((c) => c.fields);
    expect(fields.map((f) => f.field)).toContain('functions');
  });

  it('die Regelprüfung meldet vor und nach der Migration dasselbe', async () => {
    // Ein Stand enthält die Revisionen nicht, ihre Texte wären sonst Hinweise zur Übersetzung.
    const current = stateOf({ ...(await migrated('schema-v11.ecad')), revisions: [] });
    const before = stateOf(unpacked(stored()));
    const findings = (s: DocumentState) =>
      canonicalJson(
        JSON.parse(
          JSON.stringify(
            runRuleCheck({
              state: s,
              connectivity: computeConnectivity(s),
              formatDevice: createDeviceDesignationFormatter(
                s.structureNodes,
                s.settings.designationStyle,
              ),
            }),
          ),
        ),
      );
    expect(findings(current)).toBe(findings(before));
  });
});

describe('neuere Dateien: klare Meldung, Datei unverändert (Abnahme 5)', () => {
  it.each(['de', 'en'] as const)('Projekt, JSON-Ordner, Makro und Stamm (%s)', async (language) => {
    const i18n = createI18n(language);
    const text = (e: EcadError): string =>
      describeError(
        (key, params) => i18n.t(key, params ?? {}),
        (key) => i18n.exists(key),
        e,
      );
    const newer = language === 'de' ? /neueren Programmversion/ : /newer (program )?version/;
    const expectText = (e: EcadError): string => {
      const message = text(e);
      expect(message).toMatch(newer);
      expect(message).not.toContain('{{');
      return message;
    };

    const raise = (path: string, version: number): Buffer => {
      const db = new DatabaseSync(path);
      db.exec(`PRAGMA user_version = ${String(version)}`);
      db.close();
      return readFileSync(path);
    };

    const project = join(root, 'neu.ecad');
    copyFileSync(join(fixtures, 'schema-v12.ecad'), project);
    const projectBytes = raise(project, 13);
    const store = createProjectStore({ workDir: join(root, 'work'), appVersion: '0', logger });
    expect(expectText(failure(await store.open(project)))).toContain('13');
    expect(readFileSync(project)).toEqual(projectBytes);

    const files = folder(11).map((f) =>
      f.path === 'project.json'
        ? {
            path: f.path,
            bytes: new TextEncoder().encode(
              new TextDecoder().decode(f.bytes).replace(': 11,', ': 13,'),
            ),
          }
        : f,
    );
    expectText(failure(readProjectJson(files)));

    const macro = readFileSync(
      join(packages, 'core/test/fixtures/m11/macros/motorabgang.ecadmacro.json'),
      'utf8',
    ).replace('"formatVersion": 1,\n  "macro"', '"formatVersion": 3,\n  "macro"');
    expectText(
      failure(readMacro({ bytes: Buffer.from(macro), unknownFields: 'reject' }, validateMacroFile)),
    );

    const library = join(root, 'neu.ecadparts');
    copyFileSync(join(fixtures, 'articles-v1.ecadparts'), library);
    const libraryBytes = raise(library, 3);
    const service = createArticleLibraryService({
      store: createArticleLibraryStore({ logger, now: () => new Date(0) }),
      defaultPath: join(root, 'articles.ecadparts'),
      getConfiguredPath: () => library,
      setConfiguredPath: () => undefined,
      dialogs: {
        pickArticleLibraryOpenPath: () => Promise.resolve(null),
        pickArticleLibraryCreatePath: () => Promise.resolve(null),
      },
      logger,
    });
    const error = failure(service.info());
    const message = expectText(error);
    expect(message).toMatch(language === 'de' ? /Artikelstamm.*3.*2/ : /article library.*3.*2/);
    expect(message).not.toMatch(/Projekt|project/);
    expect(JSON.stringify(error)).not.toContain('ecadparts');
    expect(readFileSync(library)).toEqual(libraryBytes);
    expect(readdirSync(root).filter((n) => n.includes('.bak-'))).toEqual([]);
  });
});

describe('Funktionen auf allen Wegen (Abnahme 7)', () => {
  it('Projektdatei → abgelegter Stand → JSON-Ordner: gleicher Inhalt, drei Zustände', async () => {
    const snapshot = await migrated('schema-v12.ecad');
    const workCopy = join(root, 'schema-v12.ecad');
    const packed = value(
      packState({ workCopyPath: workCopy, documentVersion: ProjectJsonDocumentVersion }),
    );
    const archived = unpacked(packed);
    const read = value(
      readProjectJson(value(writeProjectJson({ name: 'P', description: '', snapshot }))),
    ).snapshot;
    for (const other of [archived, read]) {
      expect(canonicalJson(other.articles)).toBe(canonicalJson(snapshot.articles));
      expect(canonicalJson(other.terminalTypes)).toBe(canonicalJson(snapshot.terminalTypes));
      expect(canonicalJson(other.projectSymbols)).toBe(canonicalJson(snapshot.projectSymbols));
      const forms = other.articles.map((a) => a.functions?.length);
      expect(new Set(forms)).toEqual(new Set([undefined, 0, sampleFunctions.length]));
    }
  });
});
