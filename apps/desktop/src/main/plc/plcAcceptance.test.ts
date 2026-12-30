import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  buildPlcExchange,
  assignPlcSymbol,
  buildPlcExchangeInfo,
  createModule,
  deleteModule,
  deleteStation,
  deleteNetwork,
  computeConnectivity,
  computePlcAssignments,
  createDocumentEditor,
  createDocumentState,
  createPlcImportCommand,
  exportPlcExchange,
  planPlcImport,
  plcCsvScope,
  PlcModulePresets,
  toDocumentSnapshot,
  updateDevice,
  updateSettings,
} from '@ecad/core';
import {
  PlcAddressStyles,
  PlcPlacementIssueLevels,
  PlcSignalTypes,
  type ChangeSet,
  type Command,
  type CsvTable,
  type DocumentSnapshot,
  type DocumentState,
  type Logger,
  type PlcExchangeModel,
  type PlcImportMode,
  type SymbolInstanceObject,
  type ProjectDocumentSession,
} from '@ecad/core/contracts';
import { createSequentialIdGenerator } from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';
import { PlcImportProblemCodes } from '@ecad/io';
import {
  buildBusNodeList,
  buildPlcAddressOverview,
  buildPlcAssignmentList,
  createReportBuildContext,
  formatReportTable,
  reportTableToCsv,
} from '@ecad/reports';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPlcFixture } from '../../../e2e/m7-exchange.fixture';
import de from '../../shared/i18n/locales/de.json';
import en from '../../shared/i18n/locales/en.json';
import { readPlcResponse } from '../../renderer/plc/exchange/plcExchangeView';
import { createPlcFiles } from './plcFiles';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';

/**
 * M7 Gesamtabnahme ohne Oberfläche (T9): Fixture → .ecad speichern/öffnen → Belegung und Berichte → Export
 * (Schreibweg des Main-Prozesses) → Import in ein neues Projekt → speichern/öffnen → gleiches Austauschmodell.
 */

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const fixtureDir = resolve(import.meta.dirname, '../../../../../packages/core/test/fixtures/m7');
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- JSON-Golden je Aufrufer typisiert
const golden = <T>(name: string): T =>
  JSON.parse(readFileSync(join(fixtureDir, `foerderband.${name}.expected.json`), 'utf8')) as T;

let dir = '';
let sessions: ProjectDocumentSession[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecad-plcacc-'));
});
afterEach(async () => {
  for (const s of sessions) await s.close();
  sessions = [];
  rmSync(dir, { recursive: true, force: true });
});

function must<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const store = () =>
  createProjectStore({ workDir: join(dir, 'working'), appVersion: '0.0.0', logger: silent });

async function stateOfSession(session: ProjectDocumentSession): Promise<DocumentState> {
  return must(createDocumentState(must(await session.loadDocument())));
}

async function openProject(path: string): Promise<ProjectDocumentSession> {
  const { session, migration } = must(await store().open(path));
  expect(migration).toBeNull();
  sessions.push(session);
  return session;
}

async function newProject(): Promise<ProjectDocumentSession> {
  const session = must(await store().createNew({ name: 'Ziel' }));
  sessions.push(session);
  return session;
}

/** Befehl im Editor ausführen und das ChangeSet in die Datei-Sitzung schreiben (wie der Renderer). */
async function run(session: ProjectDocumentSession, command: Command): Promise<ChangeSet> {
  const editor = createDocumentEditor(await stateOfSession(session), {
    generateId: createSequentialIdGenerator(`acc${String(session.getRevision())}`),
    now: () => 0,
    undoLimit: 10,
  });
  const changeSet = must(editor.execute(command));
  must(
    await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet,
    }),
  );
  return changeSet;
}

function files(path: string) {
  return createPlcFiles({
    io: createInlineIoClient(),
    dialogs: {
      pickPlcExportPath: () => Promise.resolve(path),
      pickPlcImportPath: () => Promise.resolve(path),
    },
    appVersion: '0.7.0',
    now: () => '2026-12-22T12:00:00Z',
    logger: silent,
  });
}

async function exportTo(
  state: DocumentState,
  path: string,
  language: 'de' | 'en' = 'de',
): Promise<void> {
  const model = must(exportPlcExchange(state));
  const request = path.endsWith('.aml')
    ? ({ format: 'aml', model, suggestedName: 'x' } as const)
    : ({
        format: 'csv',
        model,
        suggestedName: 'x',
        dialect: language === 'de' ? 'excelDe' : 'rfc4180',
        language,
        addressStyle: state.settings.plc.addressStyle,
        info: buildPlcExchangeInfo(state, computePlcAssignments(state, computeConnectivity(state))),
      } as const);
  must(await files(path).exportFile(request));
}

async function importFrom(path: string): Promise<PlcExchangeModel> {
  const response = must(await files(path).importFile());
  const read = readPlcResponse(response);
  if (!read.ok) throw new Error(JSON.stringify(read.problems.slice(0, 5)));
  if (read.profile === 'arApc') throw new Error('unexpected profile');
  expect(read.warnings).toEqual([]);
  return read.model;
}

function reportsOf(state: DocumentState, language: 'de' | 'en' = 'de') {
  const ctx = createReportBuildContext(state);
  const options = { language, decimalSeparator: ',' } as const;
  return {
    assignment: reportTableToCsv(formatReportTable(buildPlcAssignmentList(ctx), options)),
    addresses: reportTableToCsv(formatReportTable(buildPlcAddressOverview(ctx), options)),
    bus: reportTableToCsv(formatReportTable(buildBusNodeList(ctx), options)),
  };
}

const summary = (state: DocumentState, model: PlcExchangeModel, mode: PlcImportMode) =>
  planPlcImport(state, model, mode).items.map((i) => `${i.action} ${i.entity} ${i.label}`);

describe('M7 Gesamtabnahme ohne Oberfläche', () => {
  it.each(['aml', 'csv'] as const)(
    '%s: .ecad → Belegung/Berichte → Export → neues Projekt → Import → .ecad → gleiches Modell',
    async (format) => {
      const source = await openProject(await createPlcFixture(dir));
      const state = await stateOfSession(source);
      const assignments = computePlcAssignments(state, computeConnectivity(state));
      expect(assignments.channels.size).toBe(22);
      expect([...assignments.channels.values()].filter((a) => a.status === 'reserve')).toHaveLength(
        17,
      );
      const reports = reportsOf(state);
      expect(reports.assignment).toEqual(golden<CsvTable>('plc-assignment'));
      expect(reports.addresses).toEqual(golden<CsvTable>('plc-addresses'));
      expect(reports.bus).toEqual(golden<CsvTable>('bus-nodes'));

      const file = join(dir, `sps.${format}`);
      await exportTo(state, file);
      const model = await importFrom(file);
      const full = golden<PlcExchangeModel>('plc-exchange');
      const expected = format === 'aml' ? full : plcCsvScope(full);
      expect(model).toEqual(expected);

      const target = await newProject();
      await run(target, createPlcImportCommand(model, 'addAndUpdate'));
      const saved = join(dir, 'ziel.ecad');
      must(await target.saveAs(saved));
      await target.close();
      sessions = sessions.filter((s) => s !== target);

      const reopened = await stateOfSession(await openProject(saved));
      const again = buildPlcExchange(reopened);
      expect(format === 'aml' ? again : plcCsvScope(again)).toEqual(expected);
      // Ohne Zeichnung sind alle Kanäle Reserve, Adressen und Symbolik bleiben
      const after = reportsOf(reopened);
      expect(after.assignment.rows).toHaveLength(reports.assignment.rows.length);
      expect(after.addresses.rows.map((r) => r.slice(0, 7))).toEqual(
        reports.addresses.rows.map((r) => r.slice(0, 7)),
      );
      expect(summary(reopened, model, 'addAndUpdate')).toEqual([]);
    },
  );

  it.each([
    ['german', 'iec'],
    ['iec', 'international'],
    ['international', 'german'],
  ] as const)(
    'CSV in Schreibweise %s exportiert, Projekt auf %s umgestellt: Import ändert nichts',
    async (written, current) => {
      const session = await openProject(await createPlcFixture(dir));
      if (written !== 'german') {
        await run(session, updateSettings({ plc: { addressStyle: written } }));
      }
      const file = join(dir, 'alt.csv');
      await exportTo(await stateOfSession(session), file);
      await run(session, updateSettings({ plc: { addressStyle: current } }));
      const state = await stateOfSession(session);
      expect(state.settings.plc.addressStyle).toBe(current);
      expect(summary(state, await importFrom(file), 'addAndUpdate')).toEqual([]);
    },
  );

  it('Kennzeichen der Baugruppe geändert, dann alte CSV: nur ändern lässt alles stehen; anlegen zeigt neu und fehlt', async () => {
    const session = await openProject(await createPlcFixture(dir));
    const file = join(dir, 'alt.csv');
    const before = await stateOfSession(session);
    await exportTo(before, file);
    const module = [...before.plcModules.values()].find(
      (m) => before.devices.get(m.deviceId)?.productCode === 'A2',
    );
    await run(session, updateDevice(module?.deviceId ?? '', { productCode: 'A20' }));
    const state = await stateOfSession(session);
    const model = await importFrom(file);

    const only = summary(state, model, 'updateOnly');
    expect(only).toContain('skip module =A1+S1-A2');
    expect(only).toContain('missingInFile module =A1+S1-A20');
    expect(only.filter((l) => l.startsWith('add ') || l.startsWith('update '))).toEqual([]);
    expect((await run(session, createPlcImportCommand(model, 'updateOnly'))).changes).toEqual([]);

    const add = summary(state, model, 'addAndUpdate');
    expect(add).toContain('add module =A1+S1-A2');
    expect(add.filter((l) => l.startsWith('add channel =A1+S1-A2:'))).toHaveLength(8);
    expect(add).toContain('missingInFile module =A1+S1-A20');
  });

  it('englisch: CSV-Export und -Import, Berichte ohne deutsche Köpfe und offene Schlüssel', async () => {
    const session = await openProject(await createPlcFixture(dir));
    const state = await stateOfSession(session);
    const file = join(dir, 'plc.csv');
    await exportTo(state, file, 'en');
    const head = readFileSync(file, 'utf8').split(/\r?\n/)[0] ?? '';
    expect(head).toContain('Address');
    expect(head).not.toContain('Adresse');
    expect(summary(state, await importFrom(file), 'addAndUpdate')).toEqual([]);
    const reports = reportsOf(state, 'en');
    for (const table of Object.values(reports)) {
      expect(table.header.join(';')).not.toMatch(/Kanal|Baugruppe|Steuerung|Netzwerk/);
      expect(JSON.stringify(table)).not.toMatch(/reports\.|warnings\./);
    }
  });

  it('dynamisch gebildete SPS-Textschlüssel existieren in de und en', () => {
    const required = [
      ...Object.keys(PlcPlacementIssueLevels).map((c) => `commandErrors.plc.${c}`),
      ...PlcImportProblemCodes.map((c) => `plc.import.problems.${c}`),
      ...[
        'notInProject',
        'unknownController',
        'invalidController',
        'channelInUse',
        'duplicateTerminal',
        'notAModule',
      ].map((r) => `plc.import.reasons.${r}`),
      ...['station', 'module', 'channel', 'network', 'node'].map((e) => `plc.import.entities.${e}`),
      ...PlcSignalTypes.map((t) => `inspector.option.plcSignalType.${t}`),
      ...PlcAddressStyles.map((s) => `dialogs.project.plc.style.${s}`),
      ...PlcModulePresets.map((p) => `plc.presets.${p.key}`),
      ...['syntax', 'bitRange', 'byteRange'].map((r) => `plc.address.${r}`),
    ];
    const has = (tree: unknown, key: string): boolean =>
      typeof key
        .split('.')
        .reduce<unknown>(
          (node, part) => (node as Record<string, unknown> | undefined)?.[part],
          tree,
        ) === 'string';
    expect(required.filter((k) => !has(de, k) || !has(en, k))).toEqual([]);
  });

  it('jedes geänderte Kanalfeld einer Datei ergibt ein update und wird übernommen', async () => {
    const session = await openProject(await createPlcFixture(dir));
    const state = await stateOfSession(session);
    const base = buildPlcExchange(state);
    const patches = {
      address: { byte: 9, bit: 7 },
      tagName: 'Neu_1',
      comment: 'neuer Kommentar',
      signal: '230 V AC',
    } as const;
    for (const [field, value] of Object.entries(patches)) {
      const model: PlcExchangeModel = {
        ...base,
        stations: base.stations.map((s) => ({
          ...s,
          modules: s.modules.map((m) =>
            m.designation.productCode === 'A2'
              ? {
                  ...m,
                  channels: m.channels.map((c) => (c.name === '1' ? { ...c, [field]: value } : c)),
                }
              : m,
          ),
        })),
      };
      const plan = planPlcImport(state, model, 'updateOnly');
      expect(
        plan.items.map((i) => [i.action, i.changes.map((c) => c.field)]),
        field,
      ).toEqual([['update', [field]]]);
      const editor = createDocumentEditor(state, {
        generateId: createSequentialIdGenerator('fld'),
        now: () => 0,
        undoLimit: 5,
      });
      must(editor.execute(createPlcImportCommand(model, 'updateOnly')));
      expect(buildPlcExchange(editor.getState()), field).toEqual(model);
    }
  });

  it('nur im Snapshot sichtbar: toDocumentSnapshot des Imports lädt strikt', async () => {
    const session = await newProject();
    await run(session, createPlcImportCommand(golden('plc-exchange'), 'addAndUpdate'));
    const state = await stateOfSession(session);
    const snapshot: DocumentSnapshot = toDocumentSnapshot(state, session.sessionId, 0);
    expect(createDocumentState(snapshot).ok).toBe(true);
  });
});

describe('Projekt aus Schema v7 mit losen SPS-Symbolen', () => {
  it('öffnen (Migration 8), Baugruppen auf vorhandene Geräte legen, Symbole zuordnen, speichern, öffnen', async () => {
    // Stand „vor M7“ herstellen: SPS-Daten über Befehle entfernen (Symbole bleiben lose), dann Schema 7.
    const made = await openProject(await createPlcFixture(dir));
    const full = await stateOfSession(made);
    const deviceIds = [...full.plcModules.values()].map((m) => m.deviceId);
    for (const id of [...full.plcModules.keys()]) {
      await run(made, deleteModule(id, { keepDevice: true }));
    }
    for (const id of [...full.plcStations.keys()]) await run(made, deleteStation(id));
    for (const id of [...full.busNetworks.keys()]) await run(made, deleteNetwork(id));
    const path = join(dir, 'v7.ecad');
    must(await made.saveAs(path));
    await made.close();
    sessions = sessions.filter((x) => x !== made);
    const db = new DatabaseSync(path);
    db.exec(`
      DROP TABLE custom_rule; DROP TABLE rule_exception; DROP TABLE revision;
      DROP TABLE translation; DROP TABLE revision_state_image; DROP TABLE revision_state;
      DROP TABLE image_blob;
      UPDATE project_settings SET data = json_remove(data, '$.ruleCheck', '$.revisions', '$.languages') WHERE id = 1;
      DROP TABLE bus_node; DROP TABLE bus_network; DROP TABLE plc_channel;
      DROP TABLE plc_module; DROP TABLE plc_station;
      DROP TABLE cabinet_placement; DROP TABLE cabinet_duct; DROP TABLE cabinet_rail;
      DROP INDEX page_object_by_cabinet_surface;
      ALTER TABLE page_object DROP COLUMN cabinet_surface_id;
      DROP TABLE cabinet_surface; DROP TABLE cabinet;
      DELETE FROM layer WHERE builtin_key = 'cabinet';
      UPDATE project_settings SET data = json_remove(data, '$.cabinet') WHERE id = 1;
      UPDATE project_settings SET data = json_remove(data, '$.plc') WHERE id = 1;
      DELETE FROM schema_migrations WHERE version >= 8;
      PRAGMA user_version = 7;
    `);
    db.close();

    const opened = must(await store().open(path));
    sessions.push(opened.session);
    expect(opened.migration).toMatchObject({ fromVersion: 7, toVersion: 13 });
    const session = opened.session;
    const before = await stateOfSession(session);
    const plcViews = (s: DocumentState): SymbolInstanceObject[] =>
      [...s.pageObjects.values()].filter(
        (o): o is SymbolInstanceObject =>
          o.kind === 'symbol' &&
          /^plc\.(di|do|ai)/.test(s.projectSymbols.get(o.symbolId)?.definition.key ?? ''),
      );
    expect(plcViews(before)).toHaveLength(5);
    expect(plcViews(before).filter((o) => o.channelAssignments !== undefined)).toEqual([]);

    const channelsFor = golden<PlcExchangeModel>('plc-exchange')
      .stations.flatMap((x) => x.modules)
      .filter((m) => m.channels.length > 0);
    for (const deviceId of deviceIds) {
      const code = before.devices.get(deviceId)?.productCode;
      const source = channelsFor.find((m) => m.designation.productCode === code);
      if (source === undefined) continue;
      await run(
        session,
        createModule({
          device: { existingDeviceId: deviceId },
          stationId: null,
          rack: source.rack,
          slot: source.slot,
          typeLabel: source.typeLabel ?? '',
          channels: source.channels,
        }),
      );
    }
    for (const view of plcViews(before)) {
      const state = await stateOfSession(session);
      const module = [...state.plcModules.values()].find((m) => m.deviceId === view.deviceId);
      await run(
        session,
        assignPlcSymbol(view.id, { moduleId: module?.id ?? '', channels: 'nextFree' }),
      );
    }
    must(await session.save());
    await session.close();
    sessions = sessions.filter((x) => x !== session);

    const reopened = await stateOfSession(await openProject(path));
    expect(plcViews(reopened).filter((o) => o.channelAssignments !== undefined)).toHaveLength(5);
    // Belegung aus den alten Leitungen wie in der handgeschriebenen Liste (ohne Stationen andere Reihenfolge)
    const devicesByChannel = (t: CsvTable) => t.rows.map((r) => `${r[0]}:${r[1]} ${r[7]}`).sort();
    expect(devicesByChannel(reportsOf(reopened).assignment)).toEqual(
      devicesByChannel(golden<CsvTable>('plc-assignment')),
    );
  });
});
