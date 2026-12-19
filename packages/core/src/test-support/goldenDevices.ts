import type { Device, SymbolInstanceObject } from '../contracts/device';
import type { DocumentSnapshot, Page, PageObject, StructureNode } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import { SymbolRotations, type ProjectSymbol } from '../contracts/symbol';
import { createSequentialIdGenerator } from './ids';
import { buildEmptySnapshot } from './snapshot';
import { createRng } from './rng';
import { testProjectSymbol, testSymbolList, testSymbols } from './testSymbols';

function sortById<T extends { readonly id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Referenzdokument mit Betriebsmitteln (deterministisch, bytegleich bei jedem Aufruf). `buildGoldenDocument()`
 * bleibt unverändert (M1-Golden).
 * - Seite 1 (`=A1+S1/1`) und Seite 2 (`=A1+S1/2`, Schaltplan, A3 quer).
 * - Spule `-K1` (Hauptsymbol) auf Seite 1, zwei Kontakte von `-K1` auf Seite 2, Motor `-M1` (Rolle `main`,
 *   verschobener und ausgeblendeter Gerätetext), Erde ohne Betriebsmittel, ein unplatziertes Betriebsmittel
 *   `-Q1`.
 * - Betriebsmittel `-K2` mit 8 Kontakten in allen 8 Lagen (Drehung × gespiegelt) auf Seite 1; ein Kontakt mit
 *   überschriebenen Anschlussnamen `23`/`24`.
 * - Alle sechs Testsymbole als Projektsymbole (auch unbenutzte).
 */
export function buildGoldenDeviceDocument(): DocumentSnapshot {
  const gen = createSequentialIdGenerator('golden-devices');
  const empty = buildEmptySnapshot({ sessionId: 'golden-devices-session' });

  const fnNode: StructureNode = {
    id: gen(),
    aspect: 'function',
    parentId: null,
    code: 'A1',
    description: 'Förderanlage 1',
    sortOrder: 10,
  };
  const locNode: StructureNode = {
    id: gen(),
    aspect: 'location',
    parentId: null,
    code: 'S1',
    description: 'Schaltschrank 1',
    sortOrder: 10,
  };
  const page = (number: number, title: string): Page => ({
    id: gen(),
    kind: 'schematic',
    functionNodeId: fnNode.id,
    locationNodeId: locNode.id,
    number,
    title,
    format: 'A3',
    orientation: 'landscape',
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    gridSize: null,
    fieldValues: {},
  });
  const page1 = page(1, 'Leistungsteil');
  const page2 = page(2, 'Steuerung');

  const symbols = new Map<string, ProjectSymbol>();
  for (const d of testSymbolList) symbols.set(d.key, testProjectSymbol(d, gen()));
  const sym = (key: string): ProjectSymbol => {
    const s = symbols.get(key);
    if (s === undefined) throw new Error(`unknown test symbol ${key}`);
    return s;
  };

  const device = (productCode: string, description: string, tech?: string): Device => ({
    id: gen(),
    functionNodeId: fnNode.id,
    locationNodeId: locNode.id,
    productCode,
    description,
    properties: tech === undefined ? {} : { technicalData: tech },
  });
  const k1 = device('K1', 'Netzschütz');
  const k2 = device('K2', 'Hilfsrelais');
  const m1 = device('M1', 'Förderband', '3~ 400 V, 1,5 kW');
  const q1 = device('Q1', 'Reserve (nicht platziert)');

  let z = 0;
  const instance = (
    pageId: string,
    symbolKey: string,
    deviceId: string | null,
    role: 'main' | 'secondary',
    x: number,
    y: number,
    extra: Partial<SymbolInstanceObject> = {},
  ): SymbolInstanceObject => ({
    id: gen(),
    pageId,
    layerId: BuiltinIds.layers.symbols,
    z: z++,
    kind: 'symbol',
    symbolId: sym(symbolKey).id,
    deviceId,
    role,
    position: { x, y },
    rotation: 0,
    mirrored: false,
    connectionNames: {},
    textPlacements: {},
    ...extra,
  });

  const objects: PageObject[] = [
    instance(page1.id, testSymbols.coil.key, k1.id, 'main', 6000, 5000),
    instance(page1.id, testSymbols.motor.key, m1.id, 'main', 16_000, 6000, {
      textPlacements: {
        designation: { offset: { x: 500, y: -300 }, visible: true },
        description: { offset: { x: 0, y: 0 }, visible: false },
      },
    }),
    instance(page1.id, testSymbols.earth.key, null, 'secondary', 24_000, 6000),
    instance(page2.id, testSymbols.contactNO.key, k1.id, 'secondary', 6000, 5000, {
      connectionNames: { c1: '13', c2: '14' },
    }),
    instance(page2.id, testSymbols.contactNC.key, k1.id, 'secondary', 10_000, 5000, {
      rotation: 90_000,
    }),
  ];
  // Betriebsmittel K2: 8 Kontakte in allen 8 Lagen
  let i = 0;
  for (const mirrored of [false, true]) {
    for (const rotation of SymbolRotations) {
      objects.push(
        instance(page1.id, testSymbols.contactNO.key, k2.id, 'secondary', 4000 + i * 3000, 14_000, {
          rotation,
          mirrored,
          ...(i === 3 ? { connectionNames: { c1: '23', c2: '24' } } : {}),
        }),
      );
      i++;
    }
  }

  return {
    ...empty,
    structureNodes: sortById([fnNode, locNode]),
    pages: sortById([page1, page2]),
    pageObjects: sortById(objects),
    devices: sortById([k1, k2, m1, q1]),
    projectSymbols: sortById([...symbols.values()]),
  };
}

export interface PerfSymbols {
  readonly projectSymbols: readonly ProjectSymbol[];
  readonly devices: readonly Device[];
  readonly objects: readonly SymbolInstanceObject[];
}

/**
 * Deterministische Lastdaten: `count` Symbolinstanzen auf `pageId` (abwechselnd Spule `main` und Schließer
 * `secondary` desselben Betriebsmittels `-K<n>`, ohne Struktur), zufällige Lagen innerhalb A3 quer. Gleiche
 * Argumente liefern identische Ergebnisse. Liefert Projektsymbole, Betriebsmittel und Instanzen.
 */
export function generatePerfSymbols(pageId: string, count: number, seed: number): PerfSymbols {
  const rng = createRng(seed);
  const gen = createSequentialIdGenerator(`perf-symbols-${String(seed)}`);
  const coil = testProjectSymbol(testSymbols.coil, gen());
  const contact = testProjectSymbol(testSymbols.contactNO, gen());
  const devices: Device[] = [];
  const objects: SymbolInstanceObject[] = [];
  for (let i = 0; i < count; i++) {
    const isCoil = i % 2 === 0;
    if (isCoil) {
      devices.push({
        id: gen(),
        functionNodeId: null,
        locationNodeId: null,
        productCode: `K${String(devices.length + 1)}`,
        description: '',
        properties: {},
      });
    }
    const dev = devices[devices.length - 1];
    if (dev === undefined) throw new Error('device missing');
    objects.push({
      id: gen(),
      pageId,
      layerId: BuiltinIds.layers.symbols,
      z: i,
      kind: 'symbol',
      symbolId: (isCoil ? coil : contact).id,
      deviceId: dev.id,
      role: isCoil ? 'main' : 'secondary',
      position: {
        x: Math.round(rng.int(5000, 38_000) / 400) * 400,
        y: Math.round(rng.int(5000, 24_000) / 400) * 400,
      },
      rotation: rng.pick(SymbolRotations),
      mirrored: rng.bool(),
      connectionNames: {},
      textPlacements: {},
    });
  }
  return { projectSymbols: [coil, contact], devices, objects };
}
