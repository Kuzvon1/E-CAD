import {
  approximateTextMetrics,
  computeConnectivity,
  computeConnections,
  computeConnectionsSteps,
  resolveArticleUsages,
  type DocumentSnapshot,
  type DocumentState,
  type ReportPageSetContext,
  type ReportTable,
} from '@ecad/core';
import {
  buildGoldenArticleDocument,
  buildGoldenCabinet,
  buildGoldenPlcDocument,
  buildGoldenTerminalCable,
} from '@ecad/core/test-support';
import { describe, expect, it } from 'vitest';
import {
  buildReportPageSet,
  buildReportPageSetSteps,
  createReportBuildContext,
  drain,
  getBuiltinReportTemplate,
  reportColumns,
} from '../src/index';
import { applyReportTemplate, applyReportTemplateSteps } from '../src/applyTemplate';
import { sortSteps } from '../src/steps';
import { wrapText } from '../src/wrap';
import { defaultDefinitions, projectInfo, withDefinitions } from './articles';
import { stateOf } from './foerderband';
import { layoutContext } from './helpers';

/** M12 T5 Abnahme 3 (ADR 0076): in Stücken gerechnet = am Stück gerechnet. */
const contextOf = (state: DocumentState): ReportPageSetContext => ({
  build: {
    ...createReportBuildContext(state),
    usages: resolveArticleUsages(state),
    projectInfo,
  } as unknown as ReportPageSetContext['build'],
  layout: layoutContext(undefined, state),
  language: 'de',
  decimalSeparator: ',',
});

const cabinetDefinitions = () => {
  const [base] = defaultDefinitions();
  if (base === undefined) throw new Error('keine Definition');
  return (['cabinetWiringList', 'cabinetLabelList', 'cabinetDuctList'] as const).map(
    (reportKind, i) => ({
      ...base,
      id: `00000000-0000-4000-8000-00000000c00${String(i)}`,
      reportKind,
      section: 'back' as const,
      sortIndex: 20 + i,
    }),
  );
};

const projects: readonly (readonly [string, () => DocumentSnapshot])[] = [
  ['Artikel', () => withDefinitions(buildGoldenArticleDocument())],
  ['Klemmen und Kabel', () => withDefinitions(buildGoldenTerminalCable().snapshot)],
  ['SPS', () => withDefinitions(buildGoldenPlcDocument())],
  [
    'Schrank',
    () =>
      withDefinitions(buildGoldenCabinet().snapshot, [
        ...defaultDefinitions(),
        ...cabinetDefinitions(),
      ]),
  ],
];

describe('Berichtsseiten in Schritten', () => {
  it.each(projects)('%s: gleiches Ergebnis wie am Stück', (_name, snapshot) => {
    const state = stateOf(snapshot());
    const whole = buildReportPageSet(state, contextOf(state));
    const steps = buildReportPageSetSteps(state, contextOf(state));
    let count = 0;
    let next = steps.next();
    for (; next.done !== true; next = steps.next()) count++;
    expect(count).toBeGreaterThan(10);
    expect([...next.value.pages]).toEqual([...whole.pages]);
    expect(next.value.order).toEqual(whole.order);
  });

  it('Sortieren in Schritten ist stabil und gleicht Array.sort', () => {
    // Viele Gleichstände über mehrere Teilstücke hinweg.
    const items = Array.from({ length: 4567 }, (_, i) => ({ key: (i * 7919) % 97, order: i }));
    const byKey = (a: { key: number }, b: { key: number }): number => a.key - b.key;
    expect(drain(sortSteps(items, byKey))).toEqual([...items].sort(byKey));
    expect(drain(sortSteps([], byKey))).toEqual([]);
  });

  it('Vorlage mit Sortierung, Filter und Summen in Schritten wie am Stück', () => {
    const table: ReportTable = {
      kind: 'billOfMaterials',
      language: 'de',
      title: 'Stückliste',
      columns: reportColumns('billOfMaterials', 'de'),
      groups: ['a', 'b'].map((key) => ({
        key,
        title: key,
        rows: Array.from({ length: 2500 }, (_, i) => {
          const cells = reportColumns('billOfMaterials', 'de').map((c) =>
            c.key === 'manufacturer' ? `H${String(i % 13)}` : c.key === 'quantity' ? '1' : '',
          );
          return { kind: 'data' as const, cells, values: cells.map((c) => (c === '1' ? 1000 : c)) };
        }),
      })),
    };
    const template = {
      ...getBuiltinReportTemplate('billOfMaterials', 'de'),
      sort: [{ column: 'manufacturer', direction: 'desc' as const }],
      sums: ['quantity'],
    };
    const steps = applyReportTemplateSteps(table, template);
    let count = 0;
    let next = steps.next();
    for (; next.done !== true; next = steps.next()) count++;
    expect(count).toBeGreaterThan(20);
    expect(next.value).toEqual(applyReportTemplate(table, template));
    expect(next.value.groups[0]?.rows[0]?.cells).toContain('H12');
  });

  it('sehr lange Zelle: Umbruch bleibt schnell und verliert nichts', () => {
    const text = Array.from({ length: 4000 }, (_, i) => `-K${String(i)}`).join(', ');
    const lines = wrapText(approximateTextMetrics, text, 6000, 250);
    expect(lines.join(' ')).toBe(text);
  });

  it('Verbindungen in Schritten wie am Stück', () => {
    const state = stateOf(buildGoldenTerminalCable().snapshot);
    const connectivity = computeConnectivity(state);
    const steps = computeConnectionsSteps(state, connectivity);
    let next = steps.next();
    while (next.done !== true) next = steps.next();
    const whole = computeConnections(state, connectivity);
    expect(next.value.connections).toEqual(whole.connections);
    expect(next.value.meshWireIds).toEqual(whole.meshWireIds);
  });
});
