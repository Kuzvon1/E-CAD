import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  CsvTable,
  DocumentSnapshot,
  EntityKind,
  PageObject,
  ReportDefinition,
  ReportTable,
  WireEnd,
} from '@ecad/core';
import { buildGoldenCabinet, buildGoldenCabinetDocument } from '@ecad/core/test-support';
import {
  buildCabinetDuctList,
  buildCabinetLabelList,
  buildCabinetWiringList,
  buildDefinitionTable,
  createReportBuildContext,
  formatReportTable,
  layoutReportPages,
  ReportKindDependencies,
  reportTableToCsv,
} from '../src/index';
import { articleContext, defId, pageSetOf, withDefinitions } from './articles';
import { stateOf } from './foerderband';
import { expectGoldenPages, layoutContext } from './helpers';

/** Berichte M8 (T6) am Beispielschrank „Schaltschrank S1“. */
const here = dirname(fileURLToPath(import.meta.url));
const m8Dir = join(here, '..', '..', 'core', 'test', 'fixtures', 'm8');
const expected = (name: string): CsvTable =>
  JSON.parse(readFileSync(join(m8Dir, name), 'utf8')) as CsvTable;

const de = { language: 'de', decimalSeparator: ',' } as const;

function def<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('fehlt in der Fixture');
  return value;
}

const contextOf = (snapshot: DocumentSnapshot = buildGoldenCabinetDocument()) =>
  createReportBuildContext(stateOf(snapshot));

const wiringTable = (snapshot?: DocumentSnapshot): ReportTable =>
  formatReportTable(buildCabinetWiringList(contextOf(snapshot)), de);
const labelTable = (snapshot?: DocumentSnapshot): ReportTable =>
  formatReportTable(buildCabinetLabelList(contextOf(snapshot)), de);
const ductTable = (snapshot?: DocumentSnapshot): ReportTable =>
  formatReportTable(buildCabinetDuctList(contextOf(snapshot)), de);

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
  ['cabinetWiringList', 'beispielschrank.wiring-list.expected.json', wiringTable],
  ['cabinetLabelList', 'beispielschrank.label-list.expected.json', labelTable],
  ['cabinetDuctList', 'beispielschrank.duct-list.expected.json', ductTable],
] as const;

describe('Schrankberichte – Golden-Tabellen T2 (Abnahme 1)', () => {
  for (const [kind, file, table] of reports) {
    it(`${kind}: CSV-Tabelle gleich Golden, mit und ohne Vorlagenstufe`, () => {
      expect(reportTableToCsv(table())).toEqual(expected(file));
      const built = buildDefinitionTable(
        definition(kind, 1),
        articleContext(buildGoldenCabinetDocument()),
        'de',
        ',',
      );
      expect(reportTableToCsv(def(built.table ?? undefined))).toEqual(expected(file));
    });
  }

  it('Kanalbelegung nennt „Ohne Kabel“ im Gruppenkopf, nicht als Zeile', () => {
    expect(ductTable().groups.map((g) => g.title)).toEqual(['Schaltschrank S1 – Ohne Kabel']);
    const state = stateOf(buildGoldenCabinetDocument());
    const [page] = layoutReportPages(ductTable(), layoutContext(undefined, state));
    expect(page?.graphics).toContainEqual(
      expect.objectContaining({ kind: 'text', text: 'Schaltschrank S1 – Ohne Kabel' }),
    );
  });

  it('englische Texte und Dezimalpunkt', () => {
    const table = formatReportTable(buildCabinetWiringList(contextOf()), {
      language: 'en',
      decimalSeparator: '.',
    });
    expect(table.title).toBe('Wiring list');
    expect(table.groups[0]?.rows[36]?.cells.slice(5)).toEqual([
      '0.75',
      'BU',
      '1610',
      'KK4, KK1',
      'Potential 0V, order suggested; via Tür',
    ]);
  });
});

describe('Spaltenbreiten', () => {
  it('ohne Gruppenspalte zusammen 375 mm', () => {
    for (const [, , table] of reports) {
      const widths = table()
        .columns.slice(1)
        .map((c) => c.width);
      expect(widths.reduce((sum, w) => sum + w, 0)).toBe(37_500);
    }
  });
});

describe('Seitenmodell (Abnahme 2)', () => {
  it('Verdrahtungsliste: Golden mit „geschätzt“ im Spaltenkopf', () => {
    const state = stateOf(buildGoldenCabinetDocument());
    const table = formatReportTable(buildCabinetWiringList(createReportBuildContext(state)), de);
    const pages = layoutReportPages(table, layoutContext(undefined, state));
    expect(pages[0]?.designation).toBe('VDL/1');
    expect(pages[0]?.graphics).toContainEqual(
      expect.objectContaining({ kind: 'text', text: 'Länge geschätzt [mm]' }),
    );
    expectGoldenPages('cabinet.wiring-list.pages.json', pages);
  });
});

/** Fixture mit geänderten Seitenobjekten. */
function withObjects(change: (o: PageObject) => PageObject): DocumentSnapshot {
  const snapshot = buildGoldenCabinetDocument();
  return { ...snapshot, pageObjects: snapshot.pageObjects.map(change) };
}

describe('Leitungsschilder (Abnahme 3)', () => {
  it('je Nummer eine Zeile, Anzahl = Enden im Schrank', () => {
    const ctx = contextOf();
    const cabinet = def([...ctx.cabinetWiring.cabinets.values()][0]);
    const numbers = new Map<string, string>();
    // Pos. 9 und 10 (intern), 4 (nach außen), 31 (Einspeisung)
    for (const [position, number] of [
      [9, '7'],
      [10, '7'],
      [4, '12'],
      [31, '3'],
    ] as const) {
      const index = def(cabinet.wires[position - 1]?.connectionIndices[0]);
      for (const id of def(ctx.connections.connections[index]).wireIds) numbers.set(id, number);
    }
    const snapshot = withObjects((o) => {
      const number = numbers.get(o.id);
      return o.kind === 'wire' && number !== undefined
        ? { ...o, attributes: { ...o.attributes, number, numberSource: 'manual' } }
        : o;
    });
    const wires = reportTableToCsv(labelTable(snapshot)).rows.filter((r) => r[2] === 'Leitung');
    expect(wires.map((r) => r.slice(1))).toEqual([
      ['31', 'Leitung', '3', '', '', '1'],
      ['32', 'Leitung', '7', '', '', '4'],
      ['33', 'Leitung', '12', '', '', '1'],
    ]);
  });
});

describe('Warnzeilen (Abnahme 4)', () => {
  const { ids } = buildGoldenCabinet();
  const notPlaced = (): DocumentSnapshot => {
    const snapshot = buildGoldenCabinetDocument();
    return {
      ...snapshot,
      cabinetPlacements: snapshot.cabinetPlacements.filter((p) => p.id !== ids.placements['K2']),
    };
  };
  const warnings = (table: ReportTable) =>
    reportTableToCsv(table).rows.filter((_, i) => table.groups[0]?.rows[i]?.kind === 'warning');

  it('nicht platziertes Betriebsmittel: sichtbar in allen drei Berichten', () => {
    for (const table of [wiringTable(notPlaced()), labelTable(notPlaced())]) {
      expect(warnings(table).map((r) => r[1])).toEqual(['Nicht platziert: -K2']);
    }
    expect(warnings(ductTable(notPlaced()))[0]?.[1]).toMatch(/^\d+ Leitungen ohne Weg/);
    const k2 = reportTableToCsv(labelTable(notPlaced())).rows.find((r) => r[3] === '-K2');
    expect(k2?.[5]).toBe('');
  });

  it('offenes Ende: Zeile ohne Ziel und Warnzeile', () => {
    const rows = reportTableToCsv(wiringTable()).rows;
    expect(rows[3]?.[3]).toBe('+B1-S3:14');
    const ctx = contextOf();
    const cabinet = def([...ctx.cabinetWiring.cabinets.values()][0]);
    const connection = def(
      ctx.connections.connections[def(cabinet.wires[3]?.connectionIndices[0])],
    );
    const inside = def(cabinet.wires[3]).from;
    const insideObject = inside.type === 'pin' ? inside.pin.objectId : '';
    const open: WireEnd = { type: 'free', point: { x: 1000, y: 1000 } };
    const table = wiringTable(
      withObjects((o) => {
        if (o.kind !== 'wire' || !connection.wireIds.includes(o.id)) return o;
        const isInside = (e: WireEnd): boolean =>
          e.type === 'connection' && e.objectId === insideObject;
        return isInside(o.from) ? { ...o, to: open } : { ...o, from: open };
      }),
    );
    const csv = reportTableToCsv(table).rows;
    expect(csv.find((r) => r[2] === '-A2:2')?.[3]).toBe('');
    expect(warnings(table).map((r) => r[1])).toEqual(['Offenes Ende an -A2:2']);
  });
});

describe('ReportKindDependencies', () => {
  const kinds = ['cabinetWiringList', 'cabinetLabelList', 'cabinetDuctList'] as const;
  const base = withDefinitions(
    buildGoldenCabinetDocument(),
    kinds.map((k, i) => definition(k, i + 1)),
  );
  const graphics = (result: ReturnType<typeof pageSetOf>, n: number): string =>
    JSON.stringify(result.set.pages.get(defId(n))?.map((p) => p.graphics));

  const rerun = (changed: DocumentSnapshot, kind: EntityKind) =>
    pageSetOf(changed, { set: pageSetOf(base).set, changedKinds: new Set([kind]) });

  it('jede Schrank- und Artikelart löst die Neuberechnung aus', () => {
    for (const kind of kinds) {
      expect(ReportKindDependencies[kind]).toEqual(
        expect.arrayContaining([
          'cabinet',
          'cabinetSurface',
          'cabinetRail',
          'cabinetDuct',
          'cabinetPlacement',
          'article',
          'articleAssignment',
          'device',
          'pageObject',
          'stripEntry',
          'terminalType',
          'potential',
          'structureNode',
        ]),
      );
    }
    const first = pageSetOf(base);
    const same = pageSetOf(base, { set: first.set, changedKinds: new Set(['layer']) });
    expect([...same.set.reused].sort()).toEqual([defId(1), defId(2), defId(3)]);
  });

  it('geänderte Artikelbreite berechnet neu', () => {
    const changed: DocumentSnapshot = {
      ...base,
      articles: base.articles.map((a) =>
        a.orderNumber === 'BWN-ZB-1' ? { ...a, dimensions: { ...a.dimensions, width: 9_000 } } : a,
      ),
    };
    const next = rerun(changed, 'article');
    expect(next.set.reused.size).toBe(0);
    expect(graphics(next, 1)).not.toBe(graphics(pageSetOf(base), 1));
  });

  it('geänderte Kanallage berechnet neu', () => {
    const changed: DocumentSnapshot = {
      ...base,
      cabinetDucts: base.cabinetDucts.map((d) =>
        d.name === 'KK1' ? { ...d, position: { x: 2_000, y: d.position.y } } : d,
      ),
    };
    const next = rerun(changed, 'cabinetDuct');
    expect(next.set.reused.size).toBe(0);
    expect(graphics(next, 1)).not.toBe(graphics(pageSetOf(base), 1));
  });

  it('geänderte Einstellung berechnet neu', () => {
    const changed: DocumentSnapshot = {
      ...base,
      settings: {
        ...base.settings,
        cabinet: { ...base.settings.cabinet, ductMaxFillPercent: 2 },
      },
    };
    const next = rerun(changed, 'settings');
    expect(next.set.reused.size).toBe(0);
    expect(graphics(next, 3)).not.toBe(graphics(pageSetOf(base), 3));
  });
});

describe('Potenziale (Review M8 N5, N7, W7)', () => {
  /** The seven wires drawn to 0V numbered N1 … N7. */
  const numbered = (): DocumentSnapshot => {
    const { connections } = contextOf();
    const state = stateOf(buildGoldenCabinetDocument());
    const zero = [...state.potentials.values()].find((p) => p.name === '0V')?.id;
    const numbers = new Map(
      connections.connections
        .filter((c) => c.to.type === 'potential' && c.to.potentialId === zero)
        .flatMap((c, i) => c.wireIds.map((id) => [id, `N${String(i + 1)}`] as const)),
    );
    return withObjects((o) => {
      const number = numbers.get(o.id);
      return o.kind === 'wire' && number !== undefined
        ? { ...o, attributes: { ...o.attributes, number, numberSource: 'manual' } }
        : o;
    });
  };
  const All = ['N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N7'];

  it('W7: every drawn number is named in the wiring list and has a label', () => {
    const snapshot = numbered();
    const rows = reportTableToCsv(wiringTable(snapshot)).rows;
    const named = rows.flatMap((r) => [
      ...(r[4] ? [r[4]] : []),
      ...[...(r[9] ?? '').matchAll(/auch Nummer (N\d)/g)].map((m) => m[1] ?? ''),
    ]);
    expect([...new Set(named)].sort()).toEqual(All);
    const labels = reportTableToCsv(labelTable(snapshot)).rows.filter((r) => r[2] === 'Leitung');
    expect(labels.map((r) => r[3])).toEqual(All);
  });

  it('N5, N7: „nach Potenzial“; the heading mentions the open feed only for chains', () => {
    expect(wiringTable().groups[0]?.title).toBe(
      'Schaltschrank S1 – Einspeisung der Potenzialketten nicht festgelegt',
    );
    const snapshot = buildGoldenCabinetDocument();
    const { settings } = snapshot;
    const asDrawn = wiringTable({
      ...snapshot,
      settings: { ...settings, cabinet: { ...settings.cabinet, potentialWiring: 'asDrawn' } },
    });
    expect(asDrawn.groups[0]?.title).toBe('Schaltschrank S1');
    const remarks = reportTableToCsv(asDrawn).rows.map((r) => r[9]);
    expect(remarks.filter((r) => r === 'nach Potenzial')).not.toHaveLength(0);
    expect(remarks.join()).not.toContain('Einspeisung');
  });
});
