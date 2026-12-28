import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  CsvTable,
  DocumentSnapshot,
  ReportDefinition,
  ReportTemplateBody,
  SymbolInstanceObject,
} from '@ecad/core';
import { buildGoldenPlc, buildGoldenPlcDocument } from '@ecad/core/test-support';
import {
  applyReportTemplate,
  buildBusNodeList,
  buildDefinitionTable,
  buildPlcAddressOverview,
  buildPlcAssignmentList,
  buildProjectPageOrder,
  createReportBuildContext,
  formatReportTable,
  getBuiltinReportTemplate,
  layoutReportPages,
  PlcReportColumnDefaults,
  ReportGroupColumnKeys,
  ReportKindDependencies,
  reportTableToCsv,
  withPlcAssignments,
} from '../src/index';
import { articleContext, defId, pageSetOf, withDefinitions } from './articles';
import { stateOf } from './foerderband';
import { expectGoldenPages, layoutContext } from './helpers';

/** Berichte M7 (T6) am Beispielprojekt „Förderband mit SPS“. */
const here = dirname(fileURLToPath(import.meta.url));
const m7Dir = join(here, '..', '..', 'core', 'test', 'fixtures', 'm7');
const expected = (name: string): CsvTable =>
  JSON.parse(readFileSync(join(m7Dir, name), 'utf8')) as CsvTable;

const de = { language: 'de', decimalSeparator: ',' } as const;
const { ids } = buildGoldenPlc();

function def<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('fehlt in der Fixture');
  return value;
}

function contextOf(snapshot: DocumentSnapshot = buildGoldenPlcDocument()) {
  return createReportBuildContext(stateOf(snapshot));
}

const assignmentTable = (snapshot?: DocumentSnapshot) =>
  formatReportTable(buildPlcAssignmentList(contextOf(snapshot)), de);

const definition = (reportKind: ReportDefinition['reportKind'], n: number): ReportDefinition => ({
  id: defId(n),
  reportKind,
  section: 'back',
  sortIndex: n,
  title: '',
  templateId: null,
  filter: {},
  pageFormat: null,
  orientation: null,
  frameTemplateId: null,
  designationPrefix: '',
});

const reports = [
  {
    kind: 'plcAssignmentList',
    file: 'foerderband.plc-assignment.expected.json',
    model: () => buildPlcAssignmentList(contextOf()),
  },
  {
    kind: 'plcAddressOverview',
    file: 'foerderband.plc-addresses.expected.json',
    model: () => buildPlcAddressOverview(contextOf()),
  },
  {
    kind: 'busNodeList',
    file: 'foerderband.bus-nodes.expected.json',
    model: () => buildBusNodeList(contextOf()),
  },
] as const;

describe('SPS-Berichte – Golden-Tabellen T2 (Abnahme 1)', () => {
  for (const { kind, file, model } of reports) {
    it(`${kind}: CSV-Tabelle gleich Golden, mit und ohne Vorlagenstufe`, () => {
      const table = formatReportTable(model(), de);
      expect(reportTableToCsv(table)).toEqual(expected(file));
      const build = articleContext(buildGoldenPlcDocument());
      const viaDefinition = buildDefinitionTable(definition(kind, 1), build, 'de', ',');
      expect(viaDefinition.table).not.toBeNull();
      if (viaDefinition.table !== null) {
        expect(reportTableToCsv(viaDefinition.table)).toEqual(expected(file));
      }
    });

    it(`${kind}: Spalten ohne Gruppenspalte ergeben 375 mm`, () => {
      const group = ReportGroupColumnKeys[kind];
      const width = Object.entries(PlcReportColumnDefaults[kind])
        .filter(([key]) => key !== group)
        .reduce((sum, [, c]) => sum + c.width, 0);
      expect(width).toBe(37_500);
    });
  }

  it('englisch: Köpfe und Werte aus dem Katalog, keine offenen Schlüssel', () => {
    for (const { model } of reports) {
      const table = formatReportTable(model(), { language: 'en', decimalSeparator: '.' });
      const texts = JSON.stringify(table);
      expect(texts).not.toMatch(/(columns|values|groups|titles|remarks|warnings)\./);
    }
    const table = formatReportTable(buildPlcAddressOverview(contextOf()), {
      language: 'en',
      decimalSeparator: '.',
    });
    expect(table.groups[0]?.rows.map((r) => r.cells[1])).toEqual([
      'Input',
      'Input',
      'Input',
      'Output',
    ]);
  });

  it('Adressschreibweise des Projekts gilt', () => {
    const snapshot = buildGoldenPlcDocument();
    const iec = {
      ...snapshot,
      settings: { ...snapshot.settings, plc: { addressStyle: 'iec' as const } },
    };
    expect(assignmentTable(iec).groups[0]?.rows[0]?.cells[2]).toBe('%IX0.0');
  });

  it('Filter deviceIds: nur diese Baugruppe', () => {
    const a4 = def(ids.devices['A4']);
    const model = buildPlcAssignmentList(contextOf(), { deviceIds: [a4] });
    expect(model.groups.map((g) => g.designation)).toEqual(['=A1+S1-A4']);
  });
});

describe('SPS-Belegungsliste – Seitenmodell (Abnahme 2)', () => {
  const state = stateOf(buildGoldenPlcDocument());

  it('je Baugruppe eine neue Seite, Struktur im Schriftfeld, Golden', () => {
    const pages = layoutReportPages(assignmentTable(), layoutContext(undefined, state));
    expect(pages.map((p) => p.title)).toEqual(
      Array.from({ length: 4 }, () => expect.stringContaining('SPS-Belegungsliste') as string),
    );
    for (const p of pages) expect(p.locationNodeId).not.toBeNull();
    expectGoldenPages('foerderband-plc.plc-assignment.pages.json', pages);
  });

  it('stark zu lange Texte werden umgebrochen, ohne Zeichen zu verlieren (ADR 0077)', () => {
    const snapshot = buildGoldenPlcDocument();
    const long = 'Sehr langer Funktionstext '.repeat(7).trim();
    const changed = {
      ...snapshot,
      plcChannels: snapshot.plcChannels.map((c) =>
        c.id === ids.channels['A2:0'] ? { ...c, comment: long } : c,
      ),
    };
    const pages = layoutReportPages(assignmentTable(changed), layoutContext(undefined, state));
    expect(pages).toHaveLength(4);
    const texts = pages[0]?.graphics.flatMap((g) => (g.kind === 'text' ? [g.text] : [])) ?? [];
    expect(texts).not.toContain(long);
    expect(texts.join(' ')).toContain(long);
  });
});

describe('SPS-Berichte – Warnzeilen (Abnahme 3)', () => {
  it('doppelte Adresse: je eine Warnzeile in Belegungsliste und Adressübersicht', () => {
    const snapshot = buildGoldenPlcDocument();
    const changed = {
      ...snapshot,
      plcChannels: snapshot.plcChannels.map((c) =>
        c.id === ids.channels['A5:0'] ? { ...c, address: { byte: 0, bit: 0 } } : c,
      ),
    };
    const text = 'Adresse E0.0 mehrfach belegt: =A1+S1-A2:0, =A1+M1-A5:0';
    const list = assignmentTable(changed);
    const warnings = list.groups.flatMap((g) => g.rows.filter((r) => r.kind === 'warning'));
    expect(warnings.map((r) => r.cells.slice(0, 2))).toEqual([['=A1+S1-A2', text]]);
    const overview = formatReportTable(buildPlcAddressOverview(contextOf(changed)), de);
    expect(overview.groups[0]?.rows.at(-1)).toMatchObject({ kind: 'warning' });
    expect(overview.groups[0]?.rows.at(-1)?.cells.slice(0, 2)).toEqual(['SPS1', text]);
  });

  it('doppelt verdrahteter Kanal', () => {
    const snapshot = buildGoldenPlcDocument();
    const k0 = def(ids.channels['A2:0']);
    const k1 = def(ids.channels['A2:1']);
    // Darstellung von Kanal 1 auf Kanal 0 umhängen: zwei verdrahtete Darstellungen von Kanal 0.
    const changed: DocumentSnapshot = {
      ...snapshot,
      pageObjects: snapshot.pageObjects.map((o) => {
        const s = o as SymbolInstanceObject;
        if (o.kind !== 'symbol' || s.channelAssignments?.['c1']?.channelId !== k1) return o;
        return {
          ...s,
          connectionNames: { c1: '1' },
          channelAssignments: { c1: { channelId: k0, terminal: 0 } },
        };
      }),
    };
    const group = assignmentTable(changed).groups[0];
    expect(group?.rows.filter((r) => r.kind === 'warning').map((r) => r.cells[1])).toEqual([
      'Kanal =A1+S1-A2:0 ist mehrfach verdrahtet',
    ]);
  });

  it('Busteilnehmer: doppelte Adresse und leeres Netzwerk', () => {
    const snapshot = buildGoldenPlcDocument();
    const duplicate = {
      ...snapshot,
      busNodes: snapshot.busNodes.map((n) => ({ ...n, address: '7' })),
    };
    expect(buildBusNodeList(contextOf(duplicate)).networks[0]?.warnings).toEqual([
      { messageKey: 'warnings.duplicateNodeAddress', params: { address: '7' } },
    ]);
    const empty = { ...snapshot, busNodes: [] };
    expect(buildBusNodeList(contextOf(empty)).networks[0]?.warnings).toEqual([
      { messageKey: 'warnings.emptyNetwork', params: {} },
    ]);
  });
});

describe('SPS-Berichte – Vorlage (Abnahme 4)', () => {
  it('Spalte ausblenden und Filter signalType equals DI', () => {
    const base = getBuiltinReportTemplate('plcAssignmentList', 'de');
    const template: ReportTemplateBody = {
      ...base,
      columns: base.columns.map((c) => (c.key === 'tagName' ? { ...c, visible: false } : c)),
      filters: [{ column: 'signalType', operator: 'equals', value: 'DI' }],
    };
    const out = applyReportTemplate(assignmentTable(), template);
    expect(out.columns.map((c) => c.key)).not.toContain('tagName');
    expect(out.groups.map((g) => g.key)).toEqual(['=A1+S1-A2', '=A1+M1-A5']);
    expect(out.groups.flatMap((g) => g.rows)).toHaveLength(12);
  });
});

describe('SPS-Berichte – Kontext und Seitensatz', () => {
  it('Belegung erst beim Zugriff; Busteilnehmer braucht sie nicht', () => {
    let calls = 0;
    const base = contextOf();
    const ctx = withPlcAssignments({
      state: base.state,
      connectivity: base.connectivity,
      connections: base.connections,
      formatDevice: base.formatDevice,
      get plc() {
        calls++;
        return base.plc;
      },
    });
    buildBusNodeList(ctx);
    expect(calls).toBe(0);
    buildPlcAddressOverview(ctx);
    expect(calls).toBeGreaterThan(0);
    expect(base.plc).toBe(base.plc);
  });

  it('Seitensatz mit allen drei Berichten, Abhängigkeiten steuern die Neuberechnung', () => {
    const snapshot = withDefinitions(buildGoldenPlcDocument(), [
      definition('plcAssignmentList', 1),
      definition('plcAddressOverview', 2),
      definition('busNodeList', 3),
    ]);
    const first = pageSetOf(snapshot);
    expect([...first.set.pages.values()].map((p) => p.length)).toEqual([4, 1, 1]);
    expect(first.set.pages.get(defId(1))?.[0]?.designation).toBe('SPS/1');
    const again = pageSetOf(snapshot, {
      set: first.set,
      changedKinds: new Set(['busNode']),
    });
    expect([...again.set.reused].sort()).toEqual([defId(1), defId(2)]);
    expect(ReportKindDependencies.busNodeList).not.toContain('pageObject');
    expect(buildProjectPageOrder(stateOf(snapshot), new Map()).entries.length).toBeGreaterThan(0);
  });
});
