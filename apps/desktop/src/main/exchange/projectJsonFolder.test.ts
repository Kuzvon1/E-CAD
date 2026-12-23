import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDocumentState, toDocumentSnapshot } from '@ecad/core';
import { ProjectJsonDocumentVersion, type ProjectJsonFile } from '@ecad/core/contracts';
import { buildGoldenCabinetDocument } from '@ecad/core/test-support';
import { CURRENT_SCHEMA_VERSION, createProjectStore } from '@ecad/db';
import { writeProjectJson } from '@ecad/io';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';
import { createLogger, createMemorySink } from '../logging/logger';
import { ProjectController } from '../project/ProjectController';
import { createProjectJsonFiles, type ProjectFolderChange } from './projectJsonFiles';
import { applyProjectFolder, planProjectFolder, readProjectFolder } from './projectJsonFolder';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 'json' });

/** Alles geschieht in einem frischen temporären Ordner. */
let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecad-json-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const encode = (text: string) => new TextEncoder().encode(text);
const header = `{"format":"ecad-studio.project-json","formatVersion":1,"documentVersion":9}\n`;
const pageText = (id: string) => `{"page":{"id":"${id}"},"objects":[]}\n`;
const files = (...pages: string[]): ProjectJsonFile[] => [
  { path: 'data/devices.json', bytes: encode('[]\n') },
  ...pages.map((name) => ({ path: `pages/${name}.json`, bytes: encode(pageText(name)) })),
  { path: 'project.json', bytes: encode(header) },
];

async function exportTo(root: string, content: readonly ProjectJsonFile[]) {
  const plan = await planProjectFolder(root, content);
  if (!plan.ok) return plan;
  await applyProjectFolder(root, plan.value);
  return plan;
}

const rejected = (reason: string) => ({ ok: false, error: { params: { reason } } });
const list = (path: string) => readdirSync(path).sort();

describe('JSON-Ordner schreiben (ADR 0054)', () => {
  it('Stand des Dokumentmodells = Schemaversion der Datenbank', () => {
    expect(ProjectJsonDocumentVersion).toBe(CURRENT_SCHEMA_VERSION);
  });

  it('fehlender und leerer Ordner gehen, project.json wird zuletzt geschrieben', async () => {
    const root = join(dir, 'P.ecadjson');
    const plan = await planProjectFolder(root, files('a'));
    expect(plan).toMatchObject({ ok: true, value: { overwriteCount: 0 } });
    if (plan.ok) expect(plan.value.write.at(-1)?.path).toBe('project.json');
    await exportTo(root, files('a'));
    mkdirSync(join(dir, 'leer'));
    expect((await exportTo(join(dir, 'leer'), files('a'))).ok).toBe(true);
    expect(list(root)).toEqual(['data', 'pages', 'project.json']);
  });

  it('lehnt fremde Ordner ab und fasst nichts an', async () => {
    const cases: [string, string | null][] = [
      ['ohne', null],
      ['fremd', '{"format":"anderes"}'],
      ['kaputt', '<<<<<<< HEAD'],
    ];
    for (const [name, project] of cases) {
      const root = join(dir, name);
      mkdirSync(join(root, 'pages'), { recursive: true });
      writeFileSync(join(root, 'pages', 'x.json'), 'meins');
      if (project !== null) writeFileSync(join(root, 'project.json'), project);
      expect(await planProjectFolder(root, files('a'))).toMatchObject(
        rejected('jsonForeignFolder'),
      );
      expect(readFileSync(join(root, 'pages', 'x.json'), 'utf8')).toBe('meins');
    }
    writeFileSync(join(dir, 'datei'), 'x');
    expect(await planProjectFolder(join(dir, 'datei'), files())).toMatchObject(
      rejected('jsonForeignFolder'),
    );
  });

  it('überschreibt keinen neueren Stand', async () => {
    const root = join(dir, 'neu');
    mkdirSync(root);
    writeFileSync(join(root, 'project.json'), header.replace(':9}', ':12}'));
    expect(await planProjectFolder(root, files())).toMatchObject(rejected('jsonTooNew'));
  });

  it('entfernt nur alte Seiten, lässt Fremdes und schreibt Unverändertes nicht', async () => {
    const root = join(dir, 'P');
    await exportTo(root, files('a', 'b'));
    writeFileSync(join(root, 'README.md'), 'meins');
    writeFileSync(join(root, 'data', 'extra.json'), 'meins');
    writeFileSync(join(root, 'pages', 'notiz.txt'), 'meins');
    writeFileSync(join(root, 'pages', '.versteckt.json'), 'meins');
    mkdirSync(join(root, 'pages', 'ordner.json'));
    const old = new Date('2001-02-03T00:00:00Z');
    utimesSync(join(root, 'pages', 'a.json'), old, old);

    const plan = await exportTo(root, files('a', 'c'));
    expect(plan).toMatchObject({
      ok: true,
      value: {
        unchangedCount: 3,
        remove: ['pages/b.json'],
        overwriteCount: 0,
        foreign: ['data/extra.json', 'pages/ordner.json'],
        otherProject: null,
      },
    });
    expect(list(join(root, 'pages'))).toEqual([
      '.versteckt.json',
      'a.json',
      'c.json',
      'notiz.txt',
      'ordner.json',
    ]);
    expect(list(join(root, 'data'))).toEqual(['devices.json', 'extra.json']);
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('meins');
    expect(statSync(join(root, 'pages', 'a.json')).mtime).toEqual(old);
  });

  it('W4: löscht nur, was nach dem Inhalt eine Seitendatei ist; der Rest bleibt und wird genannt', async () => {
    const root = join(dir, 'P');
    await exportTo(root, files('a', 'b'));
    const own = {
      'notizen.json': '{"merke":"Schütz tauschen"}',
      'konflikt.json': '<<<<<<< HEAD',
      'halb.json': '{"page":{"id":"x"},"objects":[],"extra":1}',
    };
    for (const [name, text] of Object.entries(own)) writeFileSync(join(root, 'pages', name), text);

    expect(await exportTo(root, files('a'))).toMatchObject({
      ok: true,
      value: {
        remove: ['pages/b.json'],
        foreign: ['pages/halb.json', 'pages/konflikt.json', 'pages/notizen.json'],
      },
    });
    expect(list(join(root, 'pages'))).toEqual(['a.json', ...Object.keys(own)].sort());
  });

  it('W4: erkennt ein anderes Projekt am Namen oder an den Seiten', async () => {
    const named = (name: string, ...pages: string[]) =>
      files(...pages).map((file) =>
        file.path === 'project.json'
          ? { path: file.path, bytes: encode(header.replace('}', `,"name":"${name}"}`)) }
          : file,
      );
    const root = join(dir, 'P');
    await exportTo(root, named('Alt', 'a'));
    const otherOf = async (content: readonly ProjectJsonFile[]) => {
      const plan = await planProjectFolder(root, content);
      return plan.ok ? plan.value.otherProject : 'Fehler';
    };
    expect(await otherOf(named('Alt', 'a', 'b'))).toBeNull();
    expect(await otherOf(named('Neu', 'a'))).toEqual({ previousName: 'Alt' });
    expect(await otherOf(named('Alt', 'z'))).toEqual({ previousName: 'Alt' });
  });

  it('N1: nimmt den Rest eines abgebrochenen ersten Exports an, aber keinen fremden Ordner', async () => {
    const root = join(dir, 'P');
    mkdirSync(join(root, 'data'), { recursive: true });
    mkdirSync(join(root, 'pages'));
    writeFileSync(join(root, 'data', 'devices.json'), '[]\n');
    writeFileSync(join(root, 'pages', 'a.json'), pageText('a'));
    const temp = `.b.json.42.${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}.tmp`;
    writeFileSync(join(root, 'pages', temp), '{"pa');
    expect(await exportTo(root, files('a', 'b'))).toMatchObject({
      ok: true,
      value: { unchangedCount: 2, otherProject: null },
    });
    expect(list(root)).toEqual(['data', 'pages', 'project.json']);

    const foreign: [string, string][] = [
      ['README.md', 'meins'],
      ['data/extra.json', '[]'],
      ['data/devices.json', '{"a":1}'],
      ['pages/notizen.json', '{}'],
      ['pages/bild.png', 'x'],
      ['andere/x.json', '[]'],
    ];
    for (const [index, [path, text]] of foreign.entries()) {
      const other = join(dir, `fremd${String(index)}`);
      mkdirSync(join(other, 'data'), { recursive: true });
      mkdirSync(join(other, 'pages'));
      mkdirSync(join(other, 'andere'));
      if (!path.startsWith('andere')) rmSync(join(other, 'andere'), { recursive: true });
      writeFileSync(join(other, ...path.split('/')), text);
      expect(await planProjectFolder(other, files('a')), path).toMatchObject(
        rejected('jsonForeignFolder'),
      );
    }
  });

  it('N14: leere Ordner data/ und pages/ sperren den erneuten Export nicht', async () => {
    for (const [name, folders] of [
      ['beide', ['data', 'pages']],
      ['nur-data', ['data']],
    ] as const) {
      const root = join(dir, name);
      for (const folder of folders) mkdirSync(join(root, folder), { recursive: true });
      expect((await exportTo(root, files('a'))).ok, name).toBe(true);
      expect(list(root)).toEqual(['data', 'pages', 'project.json']);
    }
    // Ein leerer Ordner anderen Namens ist fremd.
    const other = join(dir, 'fremd-leer');
    mkdirSync(join(other, 'data'), { recursive: true });
    mkdirSync(join(other, 'andere'));
    expect(await planProjectFolder(other, files('a'))).toMatchObject(rejected('jsonForeignFolder'));
    expect(list(other)).toEqual(['andere', 'data']);
  });

  it('folgt keiner Verknüpfung', async () => {
    const outside = join(dir, 'aussen');
    mkdirSync(outside);
    writeFileSync(join(outside, 'wichtig.json'), 'meins');
    // „junction“ braucht unter Windows keine besonderen Rechte.
    const link = (path: string) => {
      symlinkSync(outside, path, 'junction');
    };

    const root = join(dir, 'P');
    mkdirSync(root);
    writeFileSync(join(root, 'project.json'), header);
    link(join(root, 'pages'));
    expect(await planProjectFolder(root, files('a'))).toMatchObject(rejected('jsonForeignFolder'));
    expect(await readProjectFolder(root)).toMatchObject(rejected('jsonUnknownFile'));

    link(join(dir, 'verweis'));
    expect(await planProjectFolder(join(dir, 'verweis'), files())).toMatchObject(
      rejected('jsonForeignFolder'),
    );
    expect(await readProjectFolder(join(dir, 'verweis'))).toMatchObject(
      rejected('jsonNotAProject'),
    );

    // Eine Verknüpfung unter pages/ wird weder gelöscht noch verfolgt.
    const other = join(dir, 'Q');
    await exportTo(other, files('a'));
    link(join(other, 'pages', 'alt.json'));
    const plan = await exportTo(other, files('b'));
    expect(plan).toMatchObject({ ok: true, value: { remove: ['pages/a.json'] } });
    expect(list(outside)).toEqual(['wichtig.json']);
    expect(await readProjectFolder(other)).toMatchObject(rejected('jsonUnknownFile'));
  });

  it('liest nur project.json, data/*.json und pages/*.json', async () => {
    const root = join(dir, 'P');
    await exportTo(root, files('a'));
    writeFileSync(join(root, 'README.md'), 'x');
    writeFileSync(join(root, 'pages', '._a.json'), 'x');
    mkdirSync(join(root, '.git'));
    const read = await readProjectFolder(root);
    expect(read.ok && read.value.map((f) => f.path)).toEqual([
      'project.json',
      'data/devices.json',
      'pages/a.json',
    ]);
  });
});

describe('JSON-Export und -Import mit echter Persistenz', () => {
  const golden = () => {
    const state = createDocumentState(buildGoldenCabinetDocument());
    if (!state.ok) throw new Error('golden');
    return toDocumentSnapshot(state.value, '', 0);
  };

  function setup() {
    const store = createProjectStore({
      workDir: join(dir, 'work'),
      appVersion: '0.9.0',
      logger,
    });
    const showError = vi.fn(() => Promise.resolve());
    const confirmUnsaved = vi.fn(() => Promise.resolve('discard' as const));
    const controller = new ProjectController({
      store,
      dialogs: {
        confirmUnsaved,
        confirmOverwriteExternal: () => Promise.resolve(false),
        pickOpenPath: () => Promise.resolve(null),
        pickSavePath: () => Promise.resolve(null),
        pickTemplatePath: () => Promise.resolve(null),
        showError,
      },
      logger,
      defaultProjectName: () => 'Neu',
      onStateChanged: () => undefined,
    });
    const dialogs = {
      pickJsonExportFolder: vi.fn(() => Promise.resolve<string | null>(join(dir, 'ziel'))),
      pickJsonImportFolder: vi.fn(() => Promise.resolve<string | null>(null)),
      confirmOverwriteProject: vi.fn((_change: ProjectFolderChange) => Promise.resolve(true)),
    };
    const io = createInlineIoClient();
    const json = createProjectJsonFiles({ dialogs, io, controller, logger });
    return { controller, dialogs, json, showError, confirmUnsaved };
  }

  function writeSource(name: string, change: (text: string) => string = (t) => t): string {
    const written = writeProjectJson({ name, description: 'Test', snapshot: golden() });
    if (!written.ok) throw new Error(written.error.detail);
    const root = join(dir, `${name}.ecadjson`);
    mkdirSync(join(root, 'data'), { recursive: true });
    mkdirSync(join(root, 'pages'), { recursive: true });
    for (const file of written.value) {
      const text = new TextDecoder().decode(file.bytes);
      writeFileSync(
        join(root, ...file.path.split('/')),
        file.path === 'data/titleBlockTemplates.json' ? change(text) : text,
      );
    }
    return root;
  }

  const tree = (root: string) =>
    Object.fromEntries(
      readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => join(e.parentPath, e.name))
        .map((path) => [path.slice(root.length), readFileSync(path, 'utf8')]),
    );

  it('Import → Export ist bytegleich und das Projekt ungespeichert', async () => {
    const source = writeSource('Schrank');
    const { controller, dialogs, json, confirmUnsaved } = setup();
    mkdirSync(join(dir, 'ziel'));
    dialogs.pickJsonImportFolder.mockResolvedValue(source);
    expect(await json.importFolder()).toEqual({ ok: true, value: null });
    const state = await controller.getState();
    expect(state).toMatchObject({
      ok: true,
      value: { status: 'open', isDirty: true, filePath: null, info: { name: 'Schrank' } },
    });

    const exported = await json.exportFolder();
    expect(exported).toMatchObject({
      ok: true,
      value: { directoryName: 'Schrank.ecadjson', unchangedCount: 0, removedCount: 0 },
    });
    expect(tree(join(dir, 'ziel', 'Schrank.ecadjson'))).toEqual(tree(source));

    // Zweiter Export: nichts zu schreiben, keine Rückfrage.
    expect(await json.exportFolder()).toMatchObject({ ok: true, value: { writtenCount: 0 } });
    expect(dialogs.confirmOverwriteProject).not.toHaveBeenCalled();

    // Ungespeichert: dieselbe Rückfrage wie bei „Öffnen“, vor der Ordnerwahl.
    confirmUnsaved.mockResolvedValueOnce('cancel' as never);
    dialogs.pickJsonImportFolder.mockClear();
    expect(await json.importFolder()).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(dialogs.pickJsonImportFolder).not.toHaveBeenCalled();
    await controller.requestQuit();
  });

  it('N2 und W4: der gewählte .ecadjson-Ordner ist das Ziel; die Rückfrage trennt beide Zahlen', async () => {
    const source = writeSource('Schrank');
    const { controller, dialogs, json } = setup();
    dialogs.pickJsonImportFolder.mockResolvedValue(source);
    await json.importFolder();
    // Ein anderes Projekt im Ordner: anderer Name, eine fremde Seite und eine eigene Datei.
    const headerPath = join(source, 'project.json');
    writeFileSync(headerPath, readFileSync(headerPath, 'utf8').replace('"Schrank"', '"Alt"'));
    writeFileSync(join(source, 'pages', 'alt.json'), pageText('alt'));
    writeFileSync(join(source, 'pages', 'notizen.json'), '{}');
    dialogs.pickJsonExportFolder.mockResolvedValue(source);
    dialogs.confirmOverwriteProject.mockResolvedValueOnce(false);

    expect(await json.exportFolder()).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(dialogs.confirmOverwriteProject).toHaveBeenCalledWith({
      folderName: 'Schrank.ecadjson',
      projectName: 'Schrank',
      overwriteCount: 1,
      removeCount: 1,
      foreign: ['pages/notizen.json'],
      otherProject: { previousName: 'Alt' },
    });
    expect(readdirSync(join(source, 'pages'))).toContain('alt.json');

    expect(await json.exportFolder()).toMatchObject({
      ok: true,
      value: { directoryName: 'Schrank.ecadjson', writtenCount: 1, removedCount: 1 },
    });
    expect(readdirSync(source).sort()).toEqual(['data', 'pages', 'project.json']);

    // Die eigene Datei bleibt; der Import nennt sie.
    expect(await json.importFolder()).toMatchObject({
      ok: false,
      error: { params: { reason: 'jsonInvalid', file: 'pages/notizen.json' } },
    });
    await controller.requestQuit();
  });

  it('geänderte mitgelieferte Vorlage: Fehler, das bisherige Projekt bleibt, nichts halb offen', async () => {
    const source = writeSource('Kaputt', (text) => {
      const templates = JSON.parse(text) as { builtinKey: string | null; name: string }[];
      for (const t of templates) if (t.builtinKey !== null) t.name = `${t.name} geändert`;
      return JSON.stringify(templates);
    });
    const { controller, dialogs, json, showError, confirmUnsaved } = setup();
    await controller.newProject({ name: 'Vorher' });
    const before = await controller.getSnapshot();
    dialogs.pickJsonImportFolder.mockResolvedValue(source);
    const result = await json.importFolder();
    expect(result).toMatchObject({ ok: false, error: { params: { reason: 'builtinModify' } } });
    expect(showError).not.toHaveBeenCalled();
    expect(confirmUnsaved).not.toHaveBeenCalled();
    expect(await controller.getState()).toMatchObject({
      ok: true,
      value: { info: { name: 'Vorher' } },
    });
    expect(await controller.getSnapshot()).toEqual(before);
    // Nur noch die Arbeitskopie des bisherigen Projekts.
    expect(readdirSync(join(dir, 'work')).filter((n) => n.endsWith('.sqlite'))).toHaveLength(1);
    await controller.requestQuit();
  });

  it('Abbruch der Ordnerwahl und ohne Projekt', async () => {
    const { json } = setup();
    expect(await json.importFolder()).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(await json.exportFolder()).toMatchObject({
      ok: false,
      error: { code: 'NO_PROJECT_OPEN' },
    });
  });
});
