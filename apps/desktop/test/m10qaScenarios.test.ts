/**
 * M10 T11: durchgehende Szenarien ohne Oberfläche über db, core, io, Main und den Bearbeitungsschutz.
 */
import { existsSync } from 'node:fs';
import { copyFile, readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BuiltinIds,
  addRevisionTitleBlockTemplate,
  addRuleExceptions,
  addTitleBlockTemplate,
  buildLabelExchange,
  buildPlcExchange,
  canonicalJson,
  compareStates,
  createCustomRule,
  createDocumentEditor,
  createDocumentState,
  createDxfImportCommand,
  createLabelImportCommand,
  createObjects,
  createPage,
  createPlcImportCommand,
  createTranslationImportCommand,
  evaluateRules,
  computeConnectivity,
  createDeviceDesignationFormatter,
  importRuleFile,
  revisionCommands,
  setTranslations,
  toDocumentSnapshot,
  updatePage,
  updateSettings,
} from '@ecad/core';
import type {
  Command,
  DocumentSnapshot,
  DocumentState,
  DxfDrawing,
  ProjectJsonContent,
  ProjectJsonFile,
  RuleFile,
  TranslationTable,
} from '@ecad/core/contracts';
import {
  buildGoldenCabinetDocument,
  buildGoldenPlcDocument,
  createSequentialIdGenerator,
} from '@ecad/core/test-support';
import { readDxf, readProjectJson } from '@ecad/io';
import { buildRevisionList, createReportBuildContext } from '@ecad/reports';
import { afterEach, describe, expect, it } from 'vitest';
import { checkProjectInfoAllowed } from '../src/renderer/document/editGuard';
import { safeCompare } from '../src/renderer/quality/revisionLogic';
import { createApp, reasonOf, value, type App } from './m10qaApp';

const here = dirname(fileURLToPath(import.meta.url));
const dbFixtures = resolve(here, '../../../packages/db/test/fixtures');
const ioGolden = resolve(here, '../../../packages/io/test/golden');

const apps: App[] = [];
const app = (): App => {
  const created = createApp();
  apps.push(created);
  return created;
};
afterEach(async () => {
  for (const a of apps.splice(0)) await a.dispose();
});

const stateOf = (snapshot: DocumentSnapshot): DocumentState => value(createDocumentState(snapshot));
const content = (state: DocumentState): string => canonicalJson(toDocumentSnapshot(state, '', 0));
/** Inhalt ohne Revisionen: das, was in einem Stand liegt. */
const drawn = (snapshot: DocumentSnapshot): string =>
  canonicalJson({ ...snapshot, revisions: [], sessionId: '', revision: 0 });

async function archived(a: App, checksum: string): Promise<DocumentState> {
  return stateOf(value(await a.loadStateContent(checksum)).snapshot);
}

async function exportFiles(a: App): Promise<ProjectJsonFile[]> {
  const exported = value(await a.controller.exportContent());
  return [...value(await a.io.run('writeProjectJson', exported))];
}

async function importFiles(a: App, files: readonly ProjectJsonFile[]): Promise<void> {
  value(await a.controller.importContent(() => Promise.resolve(readProjectJson(files))));
  await a.load();
}

async function filesOf(root: string, prefix = ''): Promise<ProjectJsonFile[]> {
  const out: ProjectJsonFile[] = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await filesOf(root, path)));
    else out.push({ path, bytes: await readFile(join(root, path)) });
  }
  return out;
}

const note = (pageId: string, text: string): Command =>
  createObjects([
    {
      kind: 'text',
      pageId,
      position: { x: 5000, y: 5000 },
      content: text,
      height: 350,
      rotation: 0,
      hAlign: 'left',
      vAlign: 'baseline',
      font: 'standard',
      color: null,
    },
  ]);

const pageByTitle = (state: DocumentState, title: string): string => {
  const page = [...state.pages.values()].find((p) => p.title === title);
  if (page === undefined) throw new Error(`no page ${title}`);
  return page.id;
};

describe('a) älteres Projekt öffnen, zweimal freigeben, vergleichen, neu öffnen', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9])(
    'Schema v%i: alles bleibt erhalten',
    async (version) => {
      const a = app();
      await copyFile(join(dbFixtures, `schema-v${String(version)}.ecad`), a.path);
      const original = await readFile(a.path);
      const opened = await a.open();
      const before = toDocumentSnapshot(opened, '', 0);
      expect(opened.revisions.size).toBe(0);
      a.run(createPage({ title: 'Übersicht Ä' }));

      const first = await a.release('A');
      expect(first.pages.notice).toBeNull();
      expect(first.pages.pages.length).toBe(a.state.pages.size);
      const atA = drawn(toDocumentSnapshot(a.state, '', 0));
      expect(reasonOf(a.editor.execute(createPage({ title: 'gesperrt' })))).toBe(
        'revisionReleased',
      );

      a.run(
        revisionCommands.openRevision({
          label: 'B',
          description: 'Nachtrag',
          createdBy: 'ÄÖ',
          createdOn: '2026-12-03',
        }),
      );
      const changedPage = pageByTitle(a.state, 'Übersicht Ä');
      a.run(note(changedPage, 'Prüfen: Schütz Ölkühler'));
      const second = await a.release('B');
      expect(second.pages.notice).toBeNull();
      // Genau die geänderte Seite; der Bericht nennt sie unter B.
      expect(second.pages.pages.map((p) => [p.pageId, p.change])).toEqual([
        [changedPage, 'changed'],
      ]);
      const rows = buildRevisionList(createReportBuildContext(a.state)).rows;
      expect(rows.filter((r) => r.page?.pageId === changedPage).length).toBe(2);

      const stateA = await archived(a, first.info.checksum);
      const comparison = compareStates(stateA, await archived(a, second.info.checksum));
      expect(comparison.changes.length).toBeGreaterThan(0);
      const expected = content(a.state);

      await a.save();
      await a.close();
      const reopened = await a.open();
      expect(content(reopened)).toBe(expected);
      expect(drawn(value(await a.loadStateContent(first.info.checksum)).snapshot)).toBe(atA);
      expect(drawn(value(await a.loadStateContent(second.info.checksum)).snapshot)).toBe(
        drawn(toDocumentSnapshot(reopened, '', 0)),
      );
      // Alles aus der alten Datei ist noch da.
      for (const page of before.pages) expect(reopened.pages.get(page.id)).toEqual(page);
      for (const o of before.pageObjects) expect(reopened.pageObjects.get(o.id)).toEqual(o);
      for (const d of before.devices) expect(reopened.devices.get(d.id)).toEqual(d);
      if (version < 10) {
        const backup = join(a.dir, `P.v${String(version)}-backup.ecad`);
        expect(existsSync(backup)).toBe(true);
        expect(await readFile(backup)).toEqual(original);
      }
    },
    30_000,
  );
});

/** Projekt mit zwei Revisionen, eigener Regel, Ausnahme und Übersetzungen. */
async function fullProject(a: App) {
  await a.newProject();
  a.run(createPage({ title: 'Einspeisung' }));
  const first = await a.release('A');
  a.run(
    revisionCommands.openRevision({
      label: 'B',
      description: 'Zweite',
      createdBy: '',
      createdOn: '2026-12-03',
    }),
  );
  a.run(
    createCustomRule({
      name: 'Motor ohne Text',
      enabled: true,
      severity: 'error',
      object: 'device',
      combine: 'all',
      conditions: [{ field: 'functionText', propertyKey: '', operator: 'isEmpty', value: '' }],
      message: '{designation}: Text fehlt',
    }),
  );
  a.run(
    addRuleExceptions([
      {
        key: 'connection.open:x:1',
        code: 'connection.open',
        params: '{}',
        reason: 'Reserve für Zubau\nzweite Zeile',
        author: 'Jürgen',
        createdOn: '2026-12-03',
      },
    ]),
  );
  a.run(updateSettings({ languages: { source: 'de', targets: ['en', 'pl'] } }));
  a.run(
    setTranslations([
      { scope: 'all', source: 'Einspeisung', language: 'en', text: '=Supply\nfeed' },
      { scope: 'all', source: 'Einspeisung', language: 'pl', text: 'Zasilanie łódź' },
    ]),
  );
  const second = await a.release('B');
  return { first, second };
}

describe('b) JSON-Ordner: exportieren und importieren', () => {
  it('inhaltsgleich; fehlende Stände werden gemeldet, nicht verschwiegen', async () => {
    const source = app();
    const { first, second } = await fullProject(source);
    const expected = content(source.state);
    const files = await exportFiles(source);
    expect(files.some((f) => /state|\.gz/.test(f.path))).toBe(false);

    const target = app();
    await importFiles(target, files);
    expect(content(target.state)).toBe(expected);
    expect(await exportFiles(target)).toEqual(files);
    expect(value(await target.controller.listArchivedStates())).toEqual([]);
    for (const checksum of [first.info.checksum, second.info.checksum]) {
      expect(reasonOf(await target.states.load(checksum))).toBe('stateMissing');
    }
    // Die Freigabe nennt ohne alten Stand alle Seiten und sagt, warum.
    const third = await target.release('C');
    expect(third.pages.notice).toBe('missingPrevious');
    expect(third.pages.pages.map((p) => p.pageId).sort()).toEqual(
      [...target.state.pages.keys()].sort(),
    );
    // Verwerfen ohne den Stand der Vorgängerin wird abgelehnt.
    target.run(
      revisionCommands.openRevision({
        label: 'D',
        description: '',
        createdBy: '',
        createdOn: '2026-12-05',
      }),
    );
    expect(
      reasonOf(
        target.editor.execute(revisionCommands.deleteOpenRevision(target.lastRevision().id)),
      ),
    ).toBe('revisionBaselineMissing');
    // Ab C liegt wieder ein Stand vor.
    value(await target.states.load(third.info.checksum));
  });

  it('M9-Ordner (Stand 9): Import, speichern, öffnen, freigeben', async () => {
    const files = await filesOf(join(ioGolden, 'projectJson-v9', 'schaltschrank.ecadjson'));
    const a = app();
    await importFiles(a, files);
    for (const key of ['customRules', 'ruleExceptions', 'revisions', 'translations'] as const) {
      expect(toDocumentSnapshot(a.state, '', 0)[key]).toEqual([]);
    }
    const imported = content(a.state);
    const expected = value(readProjectJson(files)) satisfies ProjectJsonContent;
    expect(imported).toBe(content(stateOf(expected.snapshot)));
    await a.saveAs();
    await a.close();
    expect(content(await a.open())).toBe(imported);
    const released = await a.release('A');
    value(await a.states.load(released.info.checksum));
  });
});

describe('c) Freigabe zurücknehmen: kein gebrauchter Stand verschwindet', () => {
  async function twoReleases(a: App) {
    await a.newProject();
    a.run(createPage({ title: 'Eins' }));
    const first = await a.release('A');
    a.run(
      revisionCommands.openRevision({
        label: 'B',
        description: '',
        createdBy: '',
        createdOn: '2026-12-03',
      }),
    );
    a.run(createPage({ title: 'Zwei' }));
    const second = await a.release('B');
    return { first, second };
  }

  it('Undo, speichern, öffnen, wieder freigeben', async () => {
    const a = app();
    const { first, second } = await twoReleases(a);
    value(a.editor.undo());
    expect(a.lastRevision().status).toBe('open');
    await a.saveAs();
    await a.close();
    await a.open();
    // Nur der Stand ohne Verweis (B) ist entfernt worden.
    expect(value(await a.controller.listArchivedStates()).map((s) => s.checksum)).toEqual([
      first.info.checksum,
    ]);
    const again = await a.release('B');
    expect(again.pages.notice).toBeNull();
    expect(again.info.checksum).toBe(second.info.checksum);
    await a.save();
    await a.close();
    await a.open();
    for (const r of a.state.revisions.values()) {
      value(await a.states.load(r.stateChecksum ?? ''));
    }
    expect(a.state.revisions.size).toBe(2);
  });

  it('Undo, speichern, Redo, speichern, öffnen: beide Stände da', async () => {
    const a = app();
    const { first, second } = await twoReleases(a);
    value(a.editor.undo());
    await a.flush();
    await a.saveAs();
    value(a.editor.redo());
    await a.save();
    await a.close();
    await a.open();
    value(await a.states.load(first.info.checksum));
    value(await a.states.load(second.info.checksum));
  });

  it('gleicher Inhalt in A und B: ein Stand, er bleibt nach Undo für A erhalten', async () => {
    const a = app();
    await a.newProject();
    a.run(createPage({ title: 'Eins' }));
    const first = await a.release('A');
    const second = await a.release('B');
    expect(second.info.checksum).toBe(first.info.checksum);
    expect(second.pages.pages).toEqual([]);
    value(a.editor.undo());
    await a.flush();
    await a.saveAs();
    await a.close();
    await a.open();
    value(await a.states.load(first.info.checksum));
  });
});

/** Übersetzungen über Schreiber und Leser im Worker und den Importbefehl in ein zweites Projekt. */
describe('d) Übersetzungen über XLSX und CSV in ein anderes Projekt', () => {
  const Long = `Ä${'ö ü ß – sehr langer Text '.repeat(100)}`.slice(0, 2000);
  const texts: readonly (readonly [string, string])[] = [
    ['Überstromschütz für Kühlgebläse', 'Überlänge: Ærø ñ'],
    ['Zeile eins\nZeile zwei', 'line one\nline two\n\nline four'],
    ['=1+1', '=HYPERLINK("x")'],
    ['= Sollwert', '=\nnext'],
    ["'=bereits geschützt", "'= quoted"],
    ['-24 V', '+24 V;"DC",\tx'],
    [Long, Array.from(Long).reverse().join('')],
    ['  Rand  ', ' padded '],
  ];
  const table: TranslationTable = {
    source: 'de',
    targets: ['en'],
    rows: texts.map(([source, en]) => ({
      scope: 'all' as const,
      source,
      texts: { en },
      exported: null,
      usageCount: 1,
      row: 0,
    })),
  };

  it.each(['xlsx', 'csv'] as const)('%s: jeder Text kommt unverändert an', async (format) => {
    const a = app();
    await a.newProject();
    a.run(createPage({ title: 'Texte' }));
    const pageId = pageByTitle(a.state, 'Texte');
    for (const [source] of texts) a.run(note(pageId, source));
    const bytes = value(
      await a.io.run('writeTranslations', { table, format, language: 'de', dialect: 'excelDe' }),
    );
    const outcome = value(await a.io.run('readTranslations', { bytes }));
    if (!outcome.ok) throw new Error(JSON.stringify(outcome.problems));
    a.run(createTranslationImportCommand(outcome.table, { acceptKeys: [] }));
    const got = new Map([...a.state.translations.values()].map((t) => [t.source, t.texts['en']]));
    expect([...got].sort()).toEqual([...texts].map((t) => [...t]).sort());
    const expected = content(a.state);
    await a.saveAs();
    await a.close();
    expect(content(await a.open())).toBe(expected);
  });
});

function rules(state: DocumentState) {
  return evaluateRules({
    state,
    connectivity: computeConnectivity(state),
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  });
}

describe('e) leeres Projekt und 500 Seiten', () => {
  it('leeres Projekt: prüfen, freigeben, vergleichen, exportieren, neu öffnen', async () => {
    const a = app();
    await a.newProject('Leer');
    expect(rules(a.state).report.counts.error).toBe(0);
    const first = await a.release('A');
    const stateA = await archived(a, first.info.checksum);
    expect(safeCompare(stateA, a.state)?.changes).toEqual([]);
    expect(buildRevisionList(createReportBuildContext(a.state)).rows.length).toBe(
      1 + a.state.pages.size,
    );
    const files = await exportFiles(a);
    const b = app();
    await importFiles(b, files);
    expect(content(b.state)).toBe(content(a.state));
  });

  it('500 Seiten: zwei Freigaben, Seitenliste, speichern, öffnen', async () => {
    const a = app();
    await a.newProject('Groß');
    const tx = value(a.editor.beginTransaction('commands.createPage'));
    for (let i = 0; i < 500; i++) value(tx.execute(createPage({ title: `Seite ${String(i)}` })));
    value(tx.commit());
    const first = await a.release('A');
    expect(first.pages.pages.length).toBe(a.state.pages.size);
    a.run(
      revisionCommands.openRevision({
        label: 'B',
        description: '',
        createdBy: '',
        createdOn: '2026-12-03',
      }),
    );
    const changed = pageByTitle(a.state, 'Seite 250');
    a.run(updatePage(changed, { title: 'Seite 250 geändert' }));
    const second = await a.release('B');
    expect(second.pages.pages.map((p) => p.pageId)).toContain(changed);
    expect(second.pages.pages.length).toBeLessThan(10);
    await a.saveAs();
    const expected = content(a.state);
    await a.close();
    expect(content(await a.open())).toBe(expected);
    value(await a.states.load(first.info.checksum));
    value(await a.states.load(second.info.checksum));
  }, 60_000);
});

/** Kleinste DXF-Datei: eine Linie, 100 mm lang. */
function dxf(): DxfDrawing {
  const pairs = ['0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', '0'];
  pairs.push('10', '0', '20', '0', '11', '100', '21', '0', '0', 'ENDSEC', '0', 'EOF');
  return value(readDxf(new TextEncoder().encode(`${pairs.join('\n')}\n`)));
}

describe('f) freigegeben: jeder Import wird abgelehnt, das Dokument bleibt', () => {
  const imports: readonly (readonly [string, (state: DocumentState) => Command])[] = [
    [
      'DXF',
      (state) =>
        createDxfImportCommand(dxf(), {
          pageId: [...state.pages.values()].find((p) => p.kind === 'schematic')?.id ?? '',
          millimetersPerUnit: 1,
          scaleDenominator: 1,
          position: { x: 10_000, y: 10_000 },
          layerNames: null,
          layerMode: { type: 'single', layerId: BuiltinIds.layers.graphics },
        }),
    ],
    [
      'Beschriftungen',
      (state) =>
        createLabelImportCommand(
          buildLabelExchange(state, 'de').entries.map((e, i) => ({
            kind: e.kind,
            id: e.id,
            designation: e.designation,
            sheet: 'Beschriftung',
            exported: e.text,
            text: `aus Excel ${String(i)}`,
            row: i + 2,
          })),
          { overwriteConflictIds: [] },
        ),
    ],
    [
      'SPS',
      () => {
        const model = buildPlcExchange(stateOf(buildGoldenPlcDocument()));
        const stations = model.stations.map((s) => ({ ...s, name: `${s.name} neu` }));
        return createPlcImportCommand({ ...model, stations }, 'addAndUpdate');
      },
    ],
    [
      'Regeldatei',
      () =>
        importRuleFile({
          format: 'ecad-studio.rules',
          formatVersion: 1,
          settings: { rules: { 'connection.open': { enabled: false } }, minTextHeight: 250 },
          customRules: [],
        } satisfies RuleFile),
    ],
    [
      'Übersetzungen',
      () =>
        createTranslationImportCommand(
          {
            source: 'de',
            targets: ['en'],
            rows: [
              {
                scope: 'all',
                source: 'Neu',
                texts: { en: 'New' },
                exported: null,
                usageCount: 1,
                row: 2,
              },
            ],
          },
          { acceptKeys: [JSON.stringify(['all', 'Neu', 'en'])] },
        ),
    ],
    [
      'Schriftfeldvorlage',
      (state) => {
        const template = state.titleBlockTemplates.get(BuiltinIds.defaultTitleBlockTemplate);
        if (template === undefined) throw new Error('no template');
        return addTitleBlockTemplate('Importiert', template.definition);
      },
    ],
    ['Vorlage mit Änderungsliste', () => addRevisionTitleBlockTemplate('Mit Liste')],
  ];

  /** Übersetzungen ohne Vorkommen werden nur gewählt übernommen; der Schlüssel kommt aus dem Plan. */
  const withKnownSource = (state: DocumentState): DocumentState => {
    const editor = createDocumentEditor(state, {
      generateId: createSequentialIdGenerator('qa-src'),
    });
    const pageId = [...state.pages.values()].find((p) => p.kind === 'schematic')?.id ?? '';
    value(editor.execute(note(pageId, 'Neu')));
    return editor.getState();
  };

  it.each(imports)('%s', async (_name, build) => {
    const a = app();
    const base = stateOf(buildGoldenCabinetDocument());
    const prepared = withKnownSource(base);
    value(
      await a.controller.importContent(() =>
        Promise.resolve({
          ok: true,
          value: { name: 'S1', description: '', snapshot: toDocumentSnapshot(prepared, '', 0) },
        }),
      ),
    );
    await a.load();
    // Gegenprobe: Ohne Freigabe ändert der Import wirklich etwas.
    const command = build(a.state);
    expect(a.run(command).changes.length).toBeGreaterThan(0);
    value(a.editor.undo());

    await a.release('A');
    const before = a.state;
    const revision = a.controller.getRevision();
    expect(reasonOf(a.editor.execute(command))).toBe('revisionReleased');
    const tx = value(a.editor.beginTransaction(command.labelKey));
    value(tx.execute(command));
    expect(reasonOf(tx.commit())).toBe('revisionReleased');
    await a.flush();
    expect(content(a.state)).toBe(content(before));
    expect(a.controller.getRevision()).toBe(revision);
    expect(reasonOf(checkProjectInfoAllowed(a.state))).toBe('revisionReleased');
  });

  it('JSON-Import legt ein neues Projekt an und lässt die freigegebene Datei unberührt', async () => {
    const a = app();
    const { first } = await fullProject(a);
    await a.saveAs();
    const bytes = await readFile(a.path);
    const released = content(a.state);
    const other = await filesOf(join(ioGolden, 'projectJson', 'schaltschrank.ecadjson'));
    await importFiles(a, other);
    expect(await readFile(a.path)).toEqual(bytes);
    expect(content(await a.open())).toBe(released);
    value(await a.states.load(first.info.checksum));
  });
});
