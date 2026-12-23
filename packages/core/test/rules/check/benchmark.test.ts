import { describe, expect, it } from 'vitest';
import type {
  CustomRule,
  Device,
  DocumentState,
  Page,
  PageObject,
  PotentialDefinition,
} from '../../../src/index';
import {
  BuiltinIds,
  computeConnectivity,
  createDeviceDesignationFormatter,
  createDocumentState,
  evaluateRules,
  RuleCheckM10Budget,
  RuleCodes,
  runRuleCheck,
  toDocumentSnapshot,
} from '../../../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  generatePerfSymbols,
  generatePerfWires,
  testProjectSymbol,
  testSymbols,
} from '../../../src/test-support/index';
import { bestMedianMsSpaced } from '../../helpers';

declare const process: { env: Record<string, string | undefined> };
declare const console: { log(message: string): void };

const PAGES = 100;
const WIRES = 100;
const SYMBOLS = 50;

/** Benchmark-Projekt wie connectivity.ts (100 Seiten × 50 Symbole × 100 Leitungen, Verbinder je Seite). */
function benchState(): DocumentState {
  const gen = createSequentialIdGenerator('rule-check-bench');
  const coil = testProjectSymbol(testSymbols.coil, gen());
  const contact = testProjectSymbol(testSymbols.contactNO, gen());
  const pot = (name: string): PotentialDefinition => ({
    id: gen(),
    name,
    type: name === 'N' ? 'N' : 'L',
    voltage: '',
    description: '',
    defaultColor: null,
    defaultCrossSection: null,
  });
  const potentials = [pot('L1'), pot('N')];
  const pages: Page[] = [];
  const devices: Device[] = [];
  const objects: PageObject[] = [];
  for (let i = 0; i < PAGES; i++) {
    const page: Page = {
      id: gen(),
      kind: 'schematic',
      functionNodeId: null,
      locationNodeId: null,
      number: i + 1,
      title: '',
      format: 'A3',
      orientation: 'landscape',
      templateId: BuiltinIds.defaultTitleBlockTemplate,
      gridSize: null,
      fieldValues: {},
    };
    pages.push(page);
    const sym = generatePerfSymbols(page.id, SYMBOLS, 1000 + i);
    const symbolMap = new Map([
      [sym.projectSymbols[0]?.id, coil.id],
      [sym.projectSymbols[1]?.id, contact.id],
    ]);
    for (const d of sym.devices)
      devices.push({ ...d, productCode: `K${String(i)}0${d.productCode.slice(1)}` });
    const instances = sym.objects.map((o) => ({ ...o, symbolId: symbolMap.get(o.symbolId) ?? '' }));
    objects.push(...instances);
    objects.push(...generatePerfWires(page.id, instances, WIRES - 3, 2000 + i));
    (['L1', 'N', 'X'] as const).forEach((kind, k) => {
      const base = {
        id: gen(),
        pageId: page.id,
        layerId: BuiltinIds.layers.connectors,
        z: 9000 + k,
      };
      const position = { x: 1200 + k * 400, y: 1200 };
      const c: PageObject =
        kind === 'X'
          ? {
              ...base,
              kind: 'continuation',
              position,
              name: `X${String(i % 10)}`,
              direction: 'down',
              label: null,
            }
          : {
              ...base,
              kind: 'potentialConnector',
              position,
              potentialId: (kind === 'L1' ? potentials[0] : potentials[1])?.id ?? '',
              direction: 'down',
              label: null,
            };
      objects.push(c);
      objects.push({
        id: gen(),
        pageId: page.id,
        layerId: BuiltinIds.layers.wires,
        z: 9100 + k,
        kind: 'wire',
        from: { type: 'connector', objectId: c.id },
        to: { type: 'connection', objectId: instances[k * 7]?.id ?? '', connectionId: 'c1' },
        vertices: [{ x: 1300 + k * 400, y: 4100 }],
        routing: 'manual',
        attributes: { number: '', numberSource: 'none', crossSection: null, color: null },
        stroke: { color: null, width: null, lineType: null },
        label: null,
      });
    });
  }
  const byId = <T extends { readonly id: string }>(xs: readonly T[]): T[] =>
    [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const r = createDocumentState({
    ...buildEmptySnapshot({ sessionId: 'rule-check-bench' }),
    pages: byId(pages),
    pageObjects: byId(objects),
    devices: byId(devices),
    projectSymbols: byId([coil, contact]),
    potentials: byId(potentials),
  });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

describe('Regelprüfung – Benchmark (T4b-5)', () => {
  it('alle Regeln (auch die standardmäßig abgeschalteten) ≤ fullCheckMs (Median)', async () => {
    const state = benchState();
    const connectivity = computeConnectivity(state);
    const formatDevice = createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    );
    const options = { enabled: Object.fromEntries(RuleCodes.map((c) => [c, true])) };
    const first = runRuleCheck({ state, connectivity, formatDevice }, options); // Aufwärmen
    expect(first.messages.length).toBeGreaterThan(0);
    const ms = await bestMedianMsSpaced(
      7,
      () => {
        runRuleCheck({ state, connectivity, formatDevice }, options);
      },
      { budget: RuleCheckM10Budget.fullCheckMs, rounds: 60, pauseMs: 500 },
    );
    if (process.env['ECAD_BENCH_LOG'] !== undefined) {
      console.log(
        `Regelprüfung: ${ms.toFixed(1)} ms, ${String(first.messages.length)} Meldungen ${JSON.stringify(first.counts)}`,
      );
    }
    expect(ms).toBeLessThanOrEqual(RuleCheckM10Budget.fullCheckMs);
  }, 90_000);

  it('200 eigene Regeln mit je 3 Bedingungen: höchstens customRulesMs zusätzlich (Median)', async () => {
    const state = benchState();
    const input = {
      state,
      connectivity: computeConnectivity(state),
      formatDevice: createDeviceDesignationFormatter(
        state.structureNodes,
        state.settings.designationStyle,
      ),
    };
    const condition = (
      field: string,
      operator: CustomRule['conditions'][number]['operator'],
      value = '',
    ) => ({ field, propertyKey: '', operator, value });
    const rules = Array.from({ length: 200 }, (_, i): CustomRule => ({
      id: `rule-${String(i).padStart(3, '0')}`,
      name: `Regel ${String(i)}`,
      enabled: true,
      severity: 'warning',
      object: i % 2 === 0 ? 'device' : 'wire',
      combine: 'all',
      conditions:
        i % 2 === 0
          ? [
              condition('productCode', 'matches', '*#*'),
              condition('functionText', 'isEmpty'),
              condition('representationCount', 'greaterThan', '5'),
            ]
          : [
              condition('number', 'isEmpty'),
              condition('color', 'isEmpty'),
              condition('crossSection', 'greaterThan', '1'),
            ],
      message: '{designation}',
    }));
    const gen = createSequentialIdGenerator('bench-rules');
    const withRules = createDocumentState({
      ...toDocumentSnapshot(state, 'rules', 0),
      customRules: rules.map((r) => ({ ...r, id: gen() })),
    });
    if (!withRules.ok) throw new Error(JSON.stringify(withRules.error));
    const custom = { ...input, state: withRules.value };
    expect(evaluateRules(custom).incompleteRuleIds).toEqual([]);
    const base = await bestMedianMsSpaced(
      5,
      () => {
        evaluateRules(input);
      },
      { budget: RuleCheckM10Budget.fullCheckMs, rounds: 20, pauseMs: 200 },
    );
    const ms = await bestMedianMsSpaced(
      5,
      () => {
        evaluateRules(custom);
      },
      { budget: base + RuleCheckM10Budget.customRulesMs, rounds: 40, pauseMs: 500 },
    );
    if (process.env['ECAD_BENCH_LOG'] !== undefined) {
      console.log(`Eigene Regeln: ${base.toFixed(1)} ms ohne, ${ms.toFixed(1)} ms mit`);
    }
    expect(ms - base).toBeLessThanOrEqual(RuleCheckM10Budget.customRulesMs);
  }, 90_000);
});
