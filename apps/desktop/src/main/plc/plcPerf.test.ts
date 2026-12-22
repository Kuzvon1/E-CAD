import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildPlcExchange,
  computeConnectivity,
  computePlcAssignments,
  createDeviceDesignationFormatter,
  createDocumentEditor,
  createDocumentState,
  createPlcImportCommand,
  planPlcImport,
  runRuleCheck,
  updateChannels,
} from '@ecad/core';
import type {
  DocumentSnapshot,
  Logger,
  Page,
  PageObject,
  PlcChannel,
  SymbolInstanceObject,
  WireObject,
} from '@ecad/core/contracts';
import { buildGoldenPlc, createSequentialIdGenerator } from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';
import { readPlcAml, readPlcCsv, writePlcAml, writePlcCsv } from '@ecad/io';
import { buildPlcAssignmentList, createReportBuildContext, formatReportTable } from '@ecad/reports';
import { describe, expect, it } from 'vitest';

/**
 * M7 T9: Messwerte im großen Projekt (100 Seiten, 2000 verdrahtete Kanäle). Die Schranken sind weit; die
 * Zahlen stehen in der Ausgabe.
 */

const Pages = 100;
const PerPage = 20;

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

function must<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error).slice(0, 500));
  return r.value;
}

function def<T>(v: T | undefined): T {
  if (v === undefined) throw new Error('fixture');
  return v;
}

const uuid = (kind: number, n: number): string =>
  `00000000-0000-4000-8000-${kind.toString(16).padStart(2, '0')}${n.toString(16).padStart(10, '0')}`;

/** Seiten mit je 20 Kanalsymbolen, jedes mit eigenem Feldgerät und einer Leitung. */
function largeSnapshot(): DocumentSnapshot {
  const { snapshot, ids } = buildGoldenPlc();
  const page = def(snapshot.pages.find((p) => p.id === ids.page));
  const wire = (nr: number) =>
    def(snapshot.pageObjects.find((o) => o.id === ids.wires[nr - 45])) as WireObject;
  const symbol = (id: string) =>
    def(snapshot.pageObjects.find((o) => o.id === id)) as SymbolInstanceObject;
  const endId = (w: WireObject, end: 'from' | 'to'): string => {
    const e = w[end];
    if (e.type === 'free') throw new Error('free end');
    return e.objectId;
  };
  // Vorlagen: Taster -S3 an -A2:1 (Leitung 47), Leuchte -P2 an -A3:0 (Leitung 48)
  const kinds = [
    { wire: wire(47), channelEnd: 'to', fieldEnd: 'from' },
    { wire: wire(48), channelEnd: 'from', fieldEnd: 'to' },
  ] as const;
  const template = def(snapshot.plcModules[0]);
  const pages: Page[] = [];
  const objects: PageObject[] = [];
  const devices = [...snapshot.devices];
  const modules: (typeof template)[] = [];
  const channels: PlcChannel[] = [];
  const functionNodeId = def(devices.find((d) => d.id === template.deviceId)).functionNodeId;
  for (let p = 0; p < Pages; p++) {
    const pageId = uuid(1, p);
    pages.push({ ...page, id: pageId, number: 1000 + p });
    const output = p % 2 === 1;
    const t = kinds[output ? 1 : 0];
    const channelView = symbol(endId(t.wire, t.channelEnd));
    const fieldView = symbol(endId(t.wire, t.fieldEnd));
    const deviceId = uuid(2, p);
    devices.push({
      id: deviceId,
      functionNodeId,
      locationNodeId: null,
      productCode: `KF${String(p + 1)}`,
      description: 'Baugruppe',
      properties: {},
    });
    const moduleId = uuid(3, p);
    modules.push({
      id: moduleId,
      deviceId,
      stationId: template.stationId,
      rack: 1 + Math.floor(p / 16),
      slot: (p % 16) + 1,
      typeLabel: 'x',
    });
    for (let i = 0; i < PerPage; i++) {
      const n = p * PerPage + i;
      const channelId = uuid(4, n);
      const bit = 100 * 8 + Math.floor(p / 2) * PerPage + i;
      channels.push({
        id: channelId,
        moduleId,
        sortIndex: (i + 1) * 10,
        name: String(i),
        signalType: output ? 'digitalOutput' : 'digitalInput',
        address: { byte: Math.floor(bit / 8), bit: bit % 8 },
        tagName: `Signal_${String(n)}`,
        comment: '',
        signal: '24 V DC',
        terminals: [String(i + 1)],
      });
      const fieldDeviceId = uuid(5, n);
      devices.push({
        id: fieldDeviceId,
        functionNodeId,
        locationNodeId: null,
        productCode: `${output ? 'PF' : 'SF'}${String(n + 1)}`,
        description: `Feldgerät ${String(n + 1)}`,
        properties: {},
      });
      const dx = i * 1_900 + 2_000 - channelView.position.x;
      const channelObject = uuid(6, n);
      const fieldObject = uuid(7, n);
      const [connectionId] = Object.keys(channelView.channelAssignments ?? {});
      objects.push({
        ...channelView,
        id: channelObject,
        pageId,
        deviceId,
        position: { x: channelView.position.x + dx, y: channelView.position.y },
        connectionNames: { [def(connectionId)]: String(i + 1) },
        channelAssignments: { [def(connectionId)]: { channelId, terminal: 0 } },
      });
      objects.push({
        ...fieldView,
        id: fieldObject,
        pageId,
        deviceId: fieldDeviceId,
        position: { x: fieldView.position.x + dx, y: fieldView.position.y },
        connectionNames: {},
      });
      const end = (which: 'from' | 'to', objectId: string) => {
        const e = t.wire[which];
        return e.type === 'free' ? e : { ...e, objectId };
      };
      objects.push({
        ...t.wire,
        id: uuid(8, n),
        pageId,
        from: end('from', t.channelEnd === 'from' ? channelObject : fieldObject),
        to: end('to', t.channelEnd === 'to' ? channelObject : fieldObject),
      });
    }
  }
  return {
    ...snapshot,
    pages: [...snapshot.pages, ...pages],
    pageObjects: [...snapshot.pageObjects, ...objects],
    devices,
    plcModules: [...snapshot.plcModules, ...modules],
    plcChannels: [...snapshot.plcChannels, ...channels],
  };
}

const times: [string, number][] = [];
function timed<T>(label: string, run: () => T): T {
  const start = performance.now();
  const result = run();
  times.push([label, performance.now() - start]);
  return result;
}

describe('M7 Messwerte: 100 Seiten, 2000 Kanäle', () => {
  it('Belegung, Prüfung, Belegungsliste, Commit, Austausch und Import', async () => {
    const snapshot = largeSnapshot();
    const state = timed('Projekt laden (createDocumentState)', () =>
      must(createDocumentState(snapshot)),
    );
    const connectivity = timed('Netzliste', () => computeConnectivity(state));
    const model = timed('Belegung', () => computePlcAssignments(state, connectivity));
    const total = Pages * PerPage + 22;
    expect(model.channels.size).toBe(total);
    expect(
      [...model.channels.values()].filter((a) => a.fieldDevices.length > 0).length,
    ).toBeGreaterThan(Pages * PerPage);
    const report = timed('Regelprüfung', () =>
      runRuleCheck({
        state,
        connectivity,
        formatDevice: createDeviceDesignationFormatter(
          state.structureNodes,
          state.settings.designationStyle,
        ),
      }),
    );
    expect(report.messages.filter((m) => m.code === 'plc.duplicateAddress')).toEqual([]);
    const table = timed('Belegungsliste (Modell und Tabelle, ohne Netzliste)', () =>
      formatReportTable(buildPlcAssignmentList(createReportBuildContext(state, connectivity)), {
        language: 'de',
        decimalSeparator: ',',
      }),
    );
    expect(table.groups.flatMap((g) => g.rows).filter((r) => r.kind !== 'warning')).toHaveLength(
      total,
    );

    const editorOf = (s: typeof state) =>
      createDocumentEditor(s, {
        generateId: createSequentialIdGenerator('perf'),
        now: () => 0,
        undoLimit: 10,
      });
    const editor = editorOf(state);
    const first = def([...state.plcChannels.values()].at(-1));
    timed('Commit einer Kanaländerung', () =>
      must(editor.execute(updateChannels([{ id: first.id, patch: { tagName: 'Geaendert' } }]))),
    );
    timed('Undo dazu', () => must(editor.undo()));

    const exchange = timed('Austauschmodell', () => buildPlcExchange(state));
    const aml = timed('AML schreiben', () =>
      must(
        writePlcAml(exchange, {
          fileName: 'x.aml',
          appVersion: '0.0.0',
          writtenAt: '2026-12-22T12:00:00Z',
        }),
      ),
    );
    const csv = timed('CSV schreiben', () =>
      must(
        writePlcCsv(exchange, {
          dialect: 'excelDe',
          language: 'de',
          addressStyle: 'german',
          info: {},
        }),
      ),
    );
    const readAml = timed('AML lesen', () => readPlcAml(aml));
    timed('CSV lesen', () => readPlcCsv(csv));
    if (!readAml.ok) throw new Error('aml');

    const dir = mkdtempSync(join(tmpdir(), 'ecad-plcperf-'));
    try {
      const created = must(
        await createProjectStore({
          workDir: join(dir, 'working'),
          appVersion: '0.0.0',
          logger: silent,
        }).createNew({ name: 'Ziel' }),
      );
      const empty = must(createDocumentState(must(await created.loadDocument())));
      const target = editorOf(empty);
      timed('Importvorschau, neu', () => planPlcImport(empty, readAml.value.model, 'addAndUpdate'));
      const changeSet = timed('Import 2000 Kanäle (Commit im Editor)', () =>
        must(target.execute(createPlcImportCommand(readAml.value.model, 'addAndUpdate'))),
      );
      const start = performance.now();
      must(
        await created.applyChanges({
          sessionId: created.sessionId,
          baseRevision: created.getRevision(),
          changeSet,
        }),
      );
      times.push(['Import in die Arbeitsdatei schreiben', performance.now() - start]);
      expect(target.getState().plcChannels.size).toBe(total);
      const again = timed('Importvorschau, unverändert', () =>
        planPlcImport(target.getState(), readAml.value.model, 'addAndUpdate'),
      );
      expect(again.items).toEqual([]);
      await created.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // eslint-disable-next-line no-console -- Messwerte sind das Ergebnis dieses Tests
    for (const [label, ms] of times) console.log(`[perf] M7 ${label}: ${ms.toFixed(1)} ms`);
    for (const [label, ms] of times) expect(ms, label).toBeLessThan(10_000);
  }, 60_000);
});
