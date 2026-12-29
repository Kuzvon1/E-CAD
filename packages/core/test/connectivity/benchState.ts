import type {
  Device,
  DocumentState,
  Page,
  PageObject,
  PotentialDefinition,
  WireObject,
} from '../../src/index';
import { BuiltinIds, createDocumentState } from '../../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  generatePerfSymbols,
  generatePerfWires,
  testProjectSymbol,
  testSymbols,
} from '../../src/test-support/index';

/** Benchmark-Zustand der Netzberechnung (M3), auch für `computeConnections` (M5). */
export const PAGES = 100;
export const WIRES = 100;
export const SYMBOLS = 50;

/** 100 Seiten × 50 Symbole × 100 Leitungen, dazu je Seite Potenzialverbinder L1/N und eine Unterbrechungsstelle. */
export function benchState(pageCount: number = PAGES): DocumentState {
  const gen = createSequentialIdGenerator('connectivity-bench');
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
  for (let i = 0; i < pageCount; i++) {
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
    const wires = generatePerfWires(page.id, instances, WIRES - 3, 2000 + i);
    objects.push(...wires);
    const connectorAt = (k: number, kind: 'L1' | 'N' | 'X'): PageObject => {
      const base = {
        id: gen(),
        pageId: page.id,
        layerId: BuiltinIds.layers.connectors,
        z: 9000 + k,
      };
      const position = { x: 1200 + k * 400, y: 1200 };
      return kind === 'X'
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
    };
    (['L1', 'N', 'X'] as const).forEach((kind, k) => {
      const c = connectorAt(k, kind);
      objects.push(c);
      const target = instances[k * 7];
      const w: WireObject = {
        id: gen(),
        pageId: page.id,
        layerId: BuiltinIds.layers.wires,
        z: 9100 + k,
        kind: 'wire',
        from: { type: 'connector', objectId: c.id },
        to: { type: 'connection', objectId: target?.id ?? '', connectionId: 'c1' },
        vertices: [{ x: 1300 + k * 400, y: 4100 }],
        routing: 'manual',
        attributes: { number: '', numberSource: 'none', crossSection: null, color: null },
        stroke: { color: null, width: null, lineType: null },
        label: null,
      };
      objects.push(w);
    });
  }
  const byId = <T extends { readonly id: string }>(xs: readonly T[]): T[] =>
    [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const r = createDocumentState({
    ...buildEmptySnapshot({ sessionId: 'bench' }),
    pages: byId(pages),
    pageObjects: byId(objects),
    devices: byId(devices),
    projectSymbols: byId([coil, contact]),
    potentials: byId(potentials),
  });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}
