import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computeConnectivity, createDocumentState } from '@ecad/core';
import type {
  CsvTable,
  DocumentSnapshot,
  DocumentState,
  Logger,
  ProjectDocumentSession,
  ReportCsvExportRequest,
  ReportPdfExportRequest,
} from '@ecad/core/contracts';
import { buildGoldenCabinetDocument } from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';
import { serializeCsv } from '@ecad/io';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ductList from '../../../../../packages/core/test/fixtures/m8/beispielschrank.duct-list.expected.json';
import labelList from '../../../../../packages/core/test/fixtures/m8/beispielschrank.label-list.expected.json';
import wiringList from '../../../../../packages/core/test/fixtures/m8/beispielschrank.wiring-list.expected.json';
import {
  buildCabinetPlanPdfRequest,
  buildCsvExportRequest,
  buildPdfExportRequest,
  buildReportPreview,
  type ReportInput,
} from '../../renderer/reports/reportPipeline';
import { reportRequestValidators } from '../ipc/reportValidators';
import { createReportFiles } from './reportFiles';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';

/**
 * M8 T11: acceptance without UI. Sample cabinet → `.ecad` → reopen → plan PDF, wiring, label and duct list;
 * byte-identical before and after saving. Also with umlauts and two cabinets.
 */

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const KindKeys = [
  ['structureNode', 'structureNodes'],
  ['page', 'pages'],
  ['projectSymbol', 'projectSymbols'],
  ['device', 'devices'],
  ['potential', 'potentials'],
  ['terminalType', 'terminalTypes'],
  ['terminalStrip', 'terminalStrips'],
  ['stripEntry', 'stripEntries'],
  ['terminalBridge', 'terminalBridges'],
  ['cableType', 'cableTypes'],
  ['cable', 'cables'],
  ['cableCore', 'cableCores'],
  ['plcStation', 'plcStations'],
  ['plcModule', 'plcModules'],
  ['plcChannel', 'plcChannels'],
  ['busNetwork', 'busNetworks'],
  ['busNode', 'busNodes'],
  ['article', 'articles'],
  ['articleAssignment', 'articleAssignments'],
  ['cabinet', 'cabinets'],
  ['cabinetSurface', 'cabinetSurfaces'],
  ['cabinetRail', 'cabinetRails'],
  ['cabinetDuct', 'cabinetDucts'],
  ['cabinetPlacement', 'cabinetPlacements'],
  ['pageObject', 'pageObjects'],
] as const;

const font = new Uint8Array(
  await readFile(join(import.meta.dirname, '../../renderer/assets/fonts/NotoSans-Regular.ttf')),
);

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ecad-m8acc-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const store = () =>
  createProjectStore({ workDir: join(root, 'work'), appVersion: '0.0.0', logger: silent });

async function loaded(session: ProjectDocumentSession): Promise<DocumentSnapshot> {
  const r = await session.loadDocument();
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

function stateOf(snapshot: DocumentSnapshot): DocumentState {
  const r = createDocumentState(snapshot);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

/** Writes `target` into a new project; returns the state before saving and after reopening. */
async function saveAndReopen(
  target: DocumentSnapshot,
): Promise<{ before: DocumentState; after: DocumentState }> {
  const created = await store().createNew({ name: 'Förderband' });
  if (!created.ok) throw new Error(JSON.stringify(created.error));
  const session = created.value;
  const base = await loaded(session);
  const changes = KindKeys.flatMap(([kind, key]) => {
    const existing = new Set((base[key] as readonly { id: string }[]).map((e) => e.id));
    return (target[key] as readonly { id: string }[])
      .filter((e) => !existing.has(e.id))
      .map((e) => ({ kind, id: e.id, before: null, after: e }));
  });
  const targetPages = new Set(target.pages.map((p) => p.id));
  const removed = base.pages
    .filter((p) => !targetPages.has(p.id))
    .map((p) => ({ kind: 'page' as const, id: p.id, before: p, after: null }));
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet: { changes: [...changes, ...removed] as never },
  });
  if (!applied.ok) throw new Error(JSON.stringify(applied.error));
  const before = stateOf(await loaded(session));
  const path = join(root, 'schrank.ecad');
  const saved = await session.saveAs(path);
  if (!saved.ok) throw new Error(JSON.stringify(saved.error));
  await session.close();
  const reopened = await store().open(path);
  if (!reopened.ok) throw new Error(JSON.stringify(reopened.error));
  expect(reopened.value.migration).toBeNull();
  const after = stateOf(await loaded(reopened.value.session));
  await reopened.value.session.close();
  return { before, after };
}

const inputOf = (state: DocumentState): ReportInput => ({
  state,
  connectivity: computeConnectivity(state),
  projectInfo: {
    projectId: '00000000-0000-4000-8000-0000000000aa',
    name: 'Förderband',
    description: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    modifiedAt: '2026-01-01T00:00:00.000Z',
    createdWithAppVersion: '0.0.0',
  },
  language: 'de',
  translate: (key) => key,
});

const ReportKinds = ['cabinetWiringList', 'cabinetLabelList', 'cabinetDuctList'] as const;

/** Renderer pipeline → IPC validator → main export; returns the written files by name. */
async function exportAll(state: DocumentState): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  let current = '';
  const files = createReportFiles({
    io: createInlineIoClient(),
    dialogs: {
      pickReportPdfPath: (name) => Promise.resolve(name),
      pickReportCsvPath: (name) => Promise.resolve(name),
    },
    loadFont: () => Promise.resolve(font),
    fs: {
      writeBytes: (_path, bytes) => {
        out.set(current, bytes);
        return Promise.resolve();
      },
    },
    now: () => null,
    logger: silent,
  });
  const pdf = async (name: string, request: ReportPdfExportRequest | null) => {
    if (request === null) throw new Error(name);
    const valid = reportRequestValidators['report:export-pdf'](structuredClone(request));
    if (!valid.ok) throw new Error(`${name}: ${JSON.stringify(valid.error)}`);
    current = name;
    expect(await files.exportPdf(valid.value)).toEqual({ ok: true, value: null });
  };
  const csv = async (name: string, request: ReportCsvExportRequest) => {
    const valid = reportRequestValidators['report:export-csv'](structuredClone(request));
    if (!valid.ok) throw new Error(`${name}: ${JSON.stringify(valid.error)}`);
    current = name;
    expect(await files.exportCsv(valid.value)).toEqual({ ok: true, value: null });
  };
  const input = inputOf(state);
  await pdf('plan.pdf', buildCabinetPlanPdfRequest(input, 'Aufbauplan'));
  for (const kind of ReportKinds) {
    const options = { kind, deviceIds: null };
    await csv(`${kind}.csv`, buildCsvExportRequest(input, options, 'excelDe'));
    await pdf(`${kind}.pdf`, buildPdfExportRequest(input, buildReportPreview(input, options)));
  }
  if (process.env['ECAD_QA_DUMP'] !== undefined) {
    for (const [name, bytes] of out)
      await writeFile(join(process.env['ECAD_QA_DUMP'], name), bytes);
  }
  return out;
}

function expectSameBytes(a: Map<string, Uint8Array>, b: Map<string, Uint8Array>): void {
  expect([...a.keys()]).toEqual([...b.keys()]);
  for (const [name, bytes] of a) {
    expect(bytes.length, name).toBeGreaterThan(0);
    expect(Buffer.from(bytes).equals(Buffer.from(b.get(name) ?? [])), name).toBe(true);
  }
}

const csvOf = (table: CsvTable): Buffer => {
  const r = serializeCsv(table, 'excelDe');
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return Buffer.from(r.value);
};

const textOf = (bytes: Uint8Array | undefined): string => Buffer.from(bytes ?? []).toString('utf8');

describe('M8 acceptance without UI', () => {
  it('sample cabinet: PDF and the three lists are byte-identical before and after saving', async () => {
    const { before, after } = await saveAndReopen(buildGoldenCabinetDocument());
    const first = await exportAll(before);
    const second = await exportAll(after);
    expect(first.size).toBe(7);
    expectSameBytes(first, second);
    for (const [kind, table] of [
      ['cabinetWiringList', wiringList],
      ['cabinetLabelList', labelList],
      ['cabinetDuctList', ductList],
    ] as const) {
      expect(Buffer.from(second.get(`${kind}.csv`) ?? []).equals(csvOf(table)), kind).toBe(true);
      expect(textOf(second.get(`${kind}.pdf`)).startsWith('%PDF-')).toBe(true);
    }
  });

  it('two cabinets with umlauts and special characters: both appear, stable across saving', async () => {
    const golden = buildGoldenCabinetDocument();
    const cabinet = golden.cabinets[0];
    const door = golden.cabinetSurfaces.find((s) => s.kind === 'door');
    if (cabinet === undefined || door === undefined) throw new Error('fixture');
    const second = '99999999-0000-4000-8000-000000000001';
    const { before, after } = await saveAndReopen({
      ...golden,
      cabinets: [
        { ...cabinet, name: 'Schränk „Ü“ & <ß>; "1" µ²' },
        { ...cabinet, id: second, name: '=Pult Ω', locationNodeId: null },
      ],
      cabinetSurfaces: golden.cabinetSurfaces.map((s) =>
        s.id === door.id ? { ...s, cabinetId: second, name: 'Tür ÄÖÜ' } : s,
      ),
    });
    const first = await exportAll(before);
    expectSameBytes(first, await exportAll(after));
    const wiring = textOf(first.get('cabinetWiringList.csv'));
    // quotes are doubled, a leading "=" is defused against spreadsheet formulas
    expect(wiring).toContain('"Schränk „Ü“ & <ß>; ""1"" µ²"');
    expect(wiring).toContain("'=Pult Ω");
    for (const kind of ['cabinetLabelList', 'cabinetDuctList']) {
      expect(textOf(first.get(`${kind}.csv`)), kind).toContain('Schränk');
    }
  });
});
