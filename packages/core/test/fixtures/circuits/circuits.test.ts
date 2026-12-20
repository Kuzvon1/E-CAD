import { describe, expect, it } from 'vitest';
import { builtinLibrary } from '../../../../symbols/src/index';
import type {
  CircuitSchematicFixture,
  NetlistFile,
  NetlistLink,
  NetlistNode,
  NetlistWire,
  Point,
} from '../../../src/contracts/index';
import {
  ConnectionDirections,
  ConnectorLimits,
  JunctionLimits,
  JunctionStyles,
  NetlistFormat,
  PotentialTypes,
  WireColorPattern,
  WireLimits,
} from '../../../src/contracts/index';
import type {
  Device,
  DocumentState,
  EntityChange,
  Page,
  ProjectSymbol,
  SymbolInstanceObject,
} from '../../../src/index';
import {
  BuiltinIds,
  buildNetlist,
  computeConnectivity,
  createDeviceDesignationFormatter,
  createDocumentState,
  serializeNetlist,
  validateChangeSet,
} from '../../../src/index';
import { naturalCompareDesignation } from '../../../src/rules/deviceDesignation';
import { FunctionDefinitions } from '../../../src/rules/functionDefinitions';
import {
  buildCircuitDocument,
  buildEmptySnapshot,
  createSequentialIdGenerator,
} from '../../../src/test-support/index';
import { must } from '../../helpers';
import motorStarter from './motor-starter.devices.json';
import reversingStarter from './reversing-starter.devices.json';
import motorStarterNetlist from './motor-starter.netlist.json';
import motorStarterNetlistText from './motor-starter.netlist.json?raw';
import motorStarterSchematic from './motor-starter.schematic.json';
import reversingStarterNetlist from './reversing-starter.netlist.json';
import reversingStarterNetlistText from './reversing-starter.netlist.json?raw';
import reversingStarterSchematic from './reversing-starter.schematic.json';
import starDelta from './star-delta.devices.json';
import starDeltaNetlist from './star-delta.netlist.json';
import starDeltaNetlistText from './star-delta.netlist.json?raw';
import starDeltaSchematic from './star-delta.schematic.json';

interface FixtureSymbol {
  readonly ref: string;
  readonly key: string;
  readonly role: 'main' | 'secondary';
}
interface FixtureDevice {
  readonly productCode: string;
  readonly description: string;
  readonly symbols: readonly FixtureSymbol[];
}
interface Fixture {
  readonly name: string;
  readonly devices: readonly FixtureDevice[];
  readonly nets: readonly { readonly name: string; readonly nodes: readonly string[] }[];
}

const FIXTURES: readonly (readonly [string, Fixture])[] = [
  ['motor-starter', motorStarter as Fixture],
  ['reversing-starter', reversingStarter as Fixture],
  ['star-delta', starDelta as Fixture],
];

function symbolByKey(key: string) {
  const def = builtinLibrary.symbols.find((s) => s.key === key);
  if (def === undefined) throw new Error(`unbekanntes Symbol ${key}`);
  return def;
}

/** Baut ChangeSet und Ausgangszustand (eine Seite) aus einer Fixture. */
function build(fx: Fixture): { state: DocumentState; changes: EntityChange[] } {
  const gen = createSequentialIdGenerator('circuit-fixture');
  const page: Page = {
    id: gen(),
    kind: 'schematic',
    functionNodeId: null,
    locationNodeId: null,
    number: 1,
    title: fx.name,
    format: 'A3',
    orientation: 'landscape',
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    gridSize: null,
    fieldValues: {},
  };
  const state = must(
    createDocumentState({ ...buildEmptySnapshot({ sessionId: 'circuits' }), pages: [page] }),
  );
  const changes: EntityChange[] = [];
  const projectSymbols = new Map<string, ProjectSymbol>();
  let z = 0;
  fx.devices.forEach((d, di) => {
    const device: Device = {
      id: gen(),
      functionNodeId: null,
      locationNodeId: null,
      productCode: d.productCode,
      description: d.description,
      properties: {},
    };
    changes.push({ kind: 'device', id: device.id, before: null, after: device });
    d.symbols.forEach((s, si) => {
      let ps = projectSymbols.get(s.key);
      if (ps === undefined) {
        ps = {
          id: gen(),
          libraryId: builtinLibrary.libraryId,
          libraryVersion: builtinLibrary.version,
          connectionGrid: builtinLibrary.connectionGrid,
          definition: symbolByKey(s.key),
        };
        projectSymbols.set(s.key, ps);
        changes.push({ kind: 'projectSymbol', id: ps.id, before: null, after: ps });
      }
      const inst: SymbolInstanceObject = {
        id: gen(),
        pageId: page.id,
        layerId: BuiltinIds.layers.symbols,
        z: z++,
        kind: 'symbol',
        symbolId: ps.id,
        deviceId: device.id,
        role: s.role,
        position: { x: 4000 + si * 4000, y: 4000 + di * 4000 },
        rotation: 0,
        mirrored: false,
        connectionNames: {},
        textPlacements: {},
      };
      changes.push({ kind: 'pageObject', id: inst.id, before: null, after: inst });
    });
  });
  return { state, changes };
}

describe.each(FIXTURES)('Testschaltung %s', (_name, fx) => {
  it('ist gegen validateChangeSet mit builtinLibrary gültig', () => {
    const { state, changes } = build(fx);
    const r = validateChangeSet({ changes }, state);
    expect(r.ok ? undefined : r.error).toBeUndefined();
  });

  it('hat je Betriebsmittel genau ein Hauptsymbol und eindeutige Kennzeichen', () => {
    const codes = fx.devices.map((d) => d.productCode);
    expect(new Set(codes).size).toBe(codes.length);
    for (const d of fx.devices) {
      expect(d.symbols.filter((s) => s.role === 'main')).toHaveLength(1);
    }
    const refs = fx.devices.flatMap((d) => d.symbols.map((s) => s.ref));
    expect(new Set(refs).size).toBe(refs.length);
  });

  it('Kennbuchstabe des Betriebsmittels passt zur Funktionstabelle des Hauptsymbols', () => {
    for (const d of fx.devices) {
      const main = d.symbols.find((s) => s.role === 'main');
      const kind = symbolByKey(main?.key ?? '').functionKind;
      expect(d.productCode.charAt(0), d.productCode).toBe(
        FunctionDefinitions[kind].letterCodes.singleLetter,
      );
    }
  });

  it('Netze nennen nur vorhandene Anschlüsse, jeder Anschluss höchstens in einem Netz', () => {
    const pins = new Map<string, Set<string>>();
    for (const d of fx.devices) {
      for (const s of d.symbols) {
        pins.set(s.ref, new Set(symbolByKey(s.key).connections.map((c) => c.defaultName)));
      }
    }
    const seen = new Set<string>();
    for (const n of fx.nets) {
      expect(n.nodes.length, n.name).toBeGreaterThan(0);
      for (const node of n.nodes) {
        const [ref = '', pin = ''] = node.split(':');
        expect(pins.get(ref)?.has(pin), `${n.name}: ${node}`).toBe(true);
        expect(seen.has(node), `doppelt: ${node}`).toBe(false);
        seen.add(node);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// M3 (T5): Schaltplanbeschreibung und von Hand erstellte Netzliste
// ---------------------------------------------------------------------------

/** Raster der Testschaltpläne: 4 mm in 1/100 mm. */
const GRID = 400;

interface SchematicCase {
  readonly name: string;
  readonly devices: Fixture;
  readonly schematic: CircuitSchematicFixture;
  readonly netlist: NetlistFile;
  readonly netlistText: string;
}

const SCHEMATICS: readonly (readonly [string, SchematicCase])[] = [
  [
    'motor-starter',
    {
      name: 'motor-starter',
      devices: motorStarter as Fixture,
      schematic: motorStarterSchematic as unknown as CircuitSchematicFixture,
      netlist: motorStarterNetlist as unknown as NetlistFile,
      netlistText: motorStarterNetlistText,
    },
  ],
  [
    'reversing-starter',
    {
      name: 'reversing-starter',
      devices: reversingStarter as Fixture,
      schematic: reversingStarterSchematic as unknown as CircuitSchematicFixture,
      netlist: reversingStarterNetlist as unknown as NetlistFile,
      netlistText: reversingStarterNetlistText,
    },
  ],
  [
    'star-delta',
    {
      name: 'star-delta',
      devices: starDelta as Fixture,
      schematic: starDeltaSchematic as unknown as CircuitSchematicFixture,
      netlist: starDeltaNetlist as unknown as NetlistFile,
      netlistText: starDeltaNetlistText,
    },
  ],
];

interface SymbolRefInfo {
  readonly key: string;
  readonly productCode: string;
}

function symbolRefs(fx: Fixture): Map<string, SymbolRefInfo> {
  const m = new Map<string, SymbolRefInfo>();
  for (const d of fx.devices) {
    for (const s of d.symbols) m.set(s.ref, { key: s.key, productCode: d.productCode });
  }
  return m;
}

/** Anschlussbezeichnung → Lage relativ zur Instanz (Drehung 0, nicht gespiegelt; Test prüft das). */
function pinOffsets(
  key: string,
  names: Readonly<Record<string, string>> | undefined,
): Map<string, Point> {
  const m = new Map<string, Point>();
  for (const c of symbolByKey(key).connections) m.set(names?.[c.id] ?? c.defaultName, c.position);
  return m;
}

/** Löst die Verweise einer Schaltplanbeschreibung auf (wirft bei unbekannten Verweisen). */
function resolveSchematic(sc: SchematicCase) {
  const refs = symbolRefs(sc.devices);
  const placement = new Map(sc.schematic.placements.map((p) => [p.ref, p]));
  const pageIndex = new Map(sc.schematic.pages.map((p, i) => [p.ref, i + 1]));
  const anchors = new Map<string, { page: string; position: Point }>();
  for (const j of sc.schematic.junctions) anchors.set(j.ref, j);
  for (const c of sc.schematic.potentialConnectors) anchors.set(c.ref, c);
  for (const c of sc.schematic.continuations) anchors.set(c.ref, c);

  /** Ende → (Schlüssel für die Topologie, Seite, Lage). */
  const end = (text: string): { key: string; page: string | null; position: Point } => {
    if (text.startsWith('@')) {
      const [x = '', y = ''] = text.slice(1).split(',');
      return { key: text, page: null, position: { x: Number(x), y: Number(y) } };
    }
    const colon = text.lastIndexOf(':');
    if (colon >= 0) {
      const ref = text.slice(0, colon);
      const pin = text.slice(colon + 1);
      const p = placement.get(ref);
      const info = refs.get(ref);
      if (p === undefined || info === undefined) throw new Error(`unbekannte ref ${text}`);
      const off = pinOffsets(info.key, p.connectionNames).get(pin);
      if (off === undefined) throw new Error(`unbekannter Anschluss ${text}`);
      return {
        key: `pin:${text}`,
        page: p.page,
        position: { x: p.position.x + off.x, y: p.position.y + off.y },
      };
    }
    const a = anchors.get(text);
    if (a === undefined) throw new Error(`unbekannter Anker ${text}`);
    return { key: `obj:${text}`, page: a.page, position: a.position };
  };
  return { refs, placement, pageIndex, end };
}

/** Union-Find über die Schaltplanbeschreibung (nur Prüfhilfe für die Fixture, keine Implementierung). */
class Groups {
  private readonly parent = new Map<string, string>();
  find(a: string): string {
    let r = this.parent.get(a) ?? a;
    if (r !== a) {
      r = this.find(r);
      this.parent.set(a, r);
    }
    return r;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

function nullLast<T>(
  a: T | null | undefined,
  b: T | null | undefined,
  cmp: (x: T, y: T) => number,
) {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : 1;
  if (b === null || b === undefined) return -1;
  return cmp(a, b);
}
const nat = naturalCompareDesignation;
const num = (a: number, b: number) => a - b;

function compareNodes(a: NetlistNode, b: NetlistNode): number {
  return (
    nullLast(a.device, b.device, nat) ||
    nat(a.connection, b.connection) ||
    nat(a.page, b.page) ||
    nat(a.symbol, b.symbol) ||
    nullLast(a.occurrence, b.occurrence, num) ||
    nullLast(a.position?.x, b.position?.x, num) ||
    nullLast(a.position?.y, b.position?.y, num)
  );
}
const compareLinks = (a: NetlistLink, b: NetlistLink) =>
  nat(a.type, b.type) || nat(a.name, b.name) || nat(a.page, b.page);
const compareWires = (a: NetlistWire, b: NetlistWire) =>
  nat(a.page, b.page) ||
  nat(a.number, b.number) ||
  nullLast(a.color, b.color, nat) ||
  nullLast(a.crossSection, b.crossSection, num);
const nodeKey = (n: NetlistNode) => `${n.device ?? ''}:${n.connection}`;

function expectSorted<T>(list: readonly T[], cmp: (a: T, b: T) => number, what: string): void {
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1] as T;
    const b = list[i] as T;
    expect(cmp(a, b) <= 0, `${what}: ${JSON.stringify(a)} vor ${JSON.stringify(b)}`).toBe(true);
  }
}

function sortKeysDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeysDeep);
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(o)
        .sort()
        .map((k) => [k, sortKeysDeep(o[k])]),
    );
  }
  return v;
}

/** Segmente eines Linienzugs als [Nummer ab 1, Anfang, Ende]. */
function segments(pts: readonly Point[]): [number, Point, Point][] {
  const out: [number, Point, Point][] = [];
  pts.forEach((q, i) => {
    const p = pts[i - 1];
    if (p !== undefined) out.push([i, p, q]);
  });
  return out;
}

const sortedStrings = (xs: Iterable<string>) => [...xs].sort();

describe.each(SCHEMATICS)('Schaltplan %s (M3)', (_name, sc) => {
  const s = sc.schematic;

  it('jede Symbol-ref genau einmal platziert, auf bekannter Seite, senkrecht und im Raster', () => {
    const refs = symbolRefs(sc.devices);
    const placed = s.placements.map((p) => p.ref);
    expect(new Set(placed).size).toBe(placed.length);
    expect(sortedStrings(placed)).toEqual(sortedStrings(refs.keys()));
    const pages = new Set(s.pages.map((p) => p.ref));
    expect(pages.size).toBe(s.pages.length);
    expect(s.pages.length).toBeGreaterThanOrEqual(2);
    for (const p of s.placements) {
      expect(pages.has(p.page), p.ref).toBe(true);
      expect(p.rotation, p.ref).toBe(0);
      expect(p.mirrored, p.ref).toBe(false);
      expect(p.position.x % GRID, p.ref).toBe(0);
      expect(p.position.y % GRID, p.ref).toBe(0);
    }
  });

  it('Knoten, Verbinder und Potenziale sind eindeutig und auflösbar', () => {
    const pages = new Set(s.pages.map((p) => p.ref));
    const objRefs = [
      ...s.junctions.map((j) => j.ref),
      ...s.potentialConnectors.map((c) => c.ref),
      ...s.continuations.map((c) => c.ref),
    ];
    expect(new Set(objRefs).size).toBe(objRefs.length);
    for (const r of objRefs) expect(r.includes(':') || r.startsWith('@'), r).toBe(false);
    const potNames = s.potentials.map((p) => p.name);
    expect(new Set(potNames).size).toBe(potNames.length);
    for (const p of s.potentials) {
      expect(PotentialTypes as readonly string[]).toContain(p.type);
      if (p.defaultColor !== null) expect(p.defaultColor).toMatch(new RegExp(WireColorPattern));
    }
    for (const o of [...s.junctions, ...s.potentialConnectors, ...s.continuations]) {
      expect(pages.has(o.page), o.ref).toBe(true);
      expect(o.position.x % GRID, o.ref).toBe(0);
      expect(o.position.y % GRID, o.ref).toBe(0);
    }
    for (const j of s.junctions) expect(JunctionStyles as readonly string[]).toContain(j.style);
    for (const c of s.potentialConnectors) {
      expect(potNames, c.ref).toContain(c.potential);
      expect(ConnectionDirections as readonly string[]).toContain(c.direction);
    }
    for (const c of s.continuations) {
      expect(c.name).toMatch(new RegExp(ConnectorLimits.namePattern));
      expect(ConnectionDirections as readonly string[]).toContain(c.direction);
    }
    // Jede Potenzialdefinition wird benutzt, jede Unterbrechungsstelle hat ein Gegenstück.
    for (const n of potNames) {
      expect(
        s.potentialConnectors.some((c) => c.potential === n),
        n,
      ).toBe(true);
    }
    for (const c of s.continuations) {
      expect(s.continuations.filter((d) => d.name === c.name).length, c.name).toBeGreaterThan(1);
    }
  });

  it('Leitungen: Anker auflösbar, gleiche Seite, orthogonal im Raster, Attribute gültig', () => {
    const { end } = resolveSchematic(sc);
    const wiresAt = new Map<string, number>();
    for (const w of s.wires) {
      const a = end(w.from);
      const b = end(w.to);
      const label = `${w.page} ${w.from} → ${w.to}`;
      expect(a.key, label).not.toBe(b.key);
      expect(a.page, label).toBe(w.page);
      expect(b.page, label).toBe(w.page);
      const pts = [a.position, ...w.vertices, b.position];
      for (const [i, p, q] of segments(pts)) {
        expect(p.x === q.x && p.y === q.y, `${label}: doppelter Punkt`).toBe(false);
        expect(p.x === q.x || p.y === q.y, `${label}: schräges Segment ${i}`).toBe(true);
      }
      for (const v of w.vertices) {
        expect(v.x % GRID === 0 && v.y % GRID === 0, `${label}: Knick neben Raster`).toBe(true);
      }
      if (w.number !== undefined) expect(w.number).toMatch(new RegExp(WireLimits.numberPattern));
      if (w.color !== undefined && w.color !== null) {
        expect(w.color).toMatch(new RegExp(WireColorPattern));
      }
      if (w.crossSection !== undefined && w.crossSection !== null) {
        expect(Number.isInteger(w.crossSection) && w.crossSection > 0, label).toBe(true);
      }
      for (const k of [a.key, b.key]) {
        if (k.startsWith('obj:')) wiresAt.set(k, (wiresAt.get(k) ?? 0) + 1);
      }
    }
    for (const j of s.junctions) {
      const n = wiresAt.get(`obj:${j.ref}`) ?? 0;
      expect(n, j.ref).toBeGreaterThanOrEqual(2);
      expect(n, j.ref).toBeLessThanOrEqual(JunctionLimits.maxWires);
    }
    // Kein freies Ende in den Testschaltungen.
    expect(s.wires.some((w) => w.from.startsWith('@') || w.to.startsWith('@'))).toBe(false);
  });

  it('keine Leitung läuft über einen fremden Anschluss/Knoten/Verbinder (sonst wire.crossesAnchor)', () => {
    const { end, placement, refs } = resolveSchematic(sc);
    const anchorPoints: { page: string; key: string; p: Point }[] = [];
    for (const pl of s.placements) {
      const info = refs.get(pl.ref);
      for (const [pin, off] of pinOffsets(info?.key ?? '', pl.connectionNames)) {
        anchorPoints.push({
          page: pl.page,
          key: `pin:${pl.ref}:${pin}`,
          p: { x: pl.position.x + off.x, y: pl.position.y + off.y },
        });
      }
    }
    for (const o of [...s.junctions, ...s.potentialConnectors, ...s.continuations]) {
      anchorPoints.push({ page: o.page, key: `obj:${o.ref}`, p: o.position });
    }
    expect(placement.size).toBe(s.placements.length);
    for (const w of s.wires) {
      const a = end(w.from);
      const b = end(w.to);
      const pts = [a.position, ...w.vertices, b.position];
      for (const ap of anchorPoints) {
        if (ap.page !== w.page || ap.key === a.key || ap.key === b.key) continue;
        for (const [, p, q] of segments(pts)) {
          const onSeg =
            ap.p.x >= Math.min(p.x, q.x) &&
            ap.p.x <= Math.max(p.x, q.x) &&
            ap.p.y >= Math.min(p.y, q.y) &&
            ap.p.y <= Math.max(p.y, q.y) &&
            (p.x === q.x ? ap.p.x === p.x : ap.p.y === p.y);
          expect(onSeg, `${w.from} → ${w.to} über ${ap.key}`).toBe(false);
        }
      }
    }
  });

  it('Schaltplan verbindet genau die Netze aus devices.json (Prüfhilfe, unabhängig von T3)', () => {
    const { end } = resolveSchematic(sc);
    const g = new Groups();
    for (const w of s.wires) g.union(end(w.from).key, end(w.to).key);
    const byName = new Map<string, string>();
    for (const c of s.continuations) {
      const first = byName.get(`X:${c.name}`);
      if (first === undefined) byName.set(`X:${c.name}`, c.ref);
      else g.union(`obj:${first}`, `obj:${c.ref}`);
    }
    for (const c of s.potentialConnectors) {
      const first = byName.get(`P:${c.potential}`);
      if (first === undefined) byName.set(`P:${c.potential}`, c.ref);
      else g.union(`obj:${first}`, `obj:${c.ref}`);
    }
    const groups = new Map<string, string[]>();
    for (const n of sc.devices.nets) {
      for (const node of n.nodes) {
        const root = g.find(`pin:${node}`);
        groups.set(root, [...(groups.get(root) ?? []), node]);
      }
    }
    const actual = [...groups.values()].map((x) => [...x].sort().join(' ')).sort();
    const expected = sc.devices.nets.map((n) => [...n.nodes].sort().join(' ')).sort();
    expect(actual).toEqual(expected);
    // Jeder Anschluss eines Netzes hängt an einer Leitung (keine nur „gedachten“ Verbindungen).
    const wired = new Set(s.wires.flatMap((w) => [end(w.from).key, end(w.to).key]));
    for (const n of sc.devices.nets) {
      for (const node of n.nodes) expect(wired.has(`pin:${node}`), node).toBe(true);
    }
  });
});

describe.each(SCHEMATICS)('Erwartete Netzliste %s (von Hand, M3)', (_name, sc) => {
  const nl = sc.netlist;

  it('hat Format-ID/Version und liegt in kanonischer Byte-Form vor', () => {
    expect(nl.format).toBe(NetlistFormat.id);
    expect(nl.formatVersion).toBe(NetlistFormat.version);
    expect(sc.netlistText).toBe(`${JSON.stringify(sortKeysDeep(nl), null, 2)}\n`);
    expect(sc.netlistText.includes('\r')).toBe(false);
  });

  it('ist kanonisch sortiert (nets, nodes, links, wires, unconnected, Potenziale)', () => {
    expectSorted(
      nl.nets,
      (a, b) => nat(a.name, b.name) || nullLast(a.nodes[0], b.nodes[0], compareNodes),
      'nets',
    );
    expect(new Set(nl.nets.map((n) => n.name)).size).toBe(nl.nets.length);
    for (const n of nl.nets) {
      expectSorted(n.nodes, compareNodes, `${n.name}.nodes`);
      expectSorted(n.links, compareLinks, `${n.name}.links`);
      expectSorted(n.wires, compareWires, `${n.name}.wires`);
      expectSorted(n.potentials, nat, `${n.name}.potentials`);
      expectSorted(n.propagatedPotentials, nat, `${n.name}.propagatedPotentials`);
      for (const p of n.propagatedPotentials) expect(n.potentials, n.name).not.toContain(p);
    }
    expectSorted(nl.unconnected, compareNodes, 'unconnected');
  });

  it('Netznamen folgen der Regel Potenzial → Unterbrechungsstelle → ~kleinster Knoten', () => {
    for (const n of nl.nets) {
      const conts = n.links.filter((l) => l.type === 'continuation').map((l) => l.name);
      if (n.potentials.length > 0) {
        expect(n.nameSource, n.name).toBe('potential');
        expect(n.name).toBe(n.potentials.join(' | '));
      } else if (conts.length > 0) {
        expect(n.nameSource, n.name).toBe('continuation');
        expect(n.name).toBe([...conts].sort(nat)[0]);
      } else {
        expect(n.nameSource, n.name).toBe('derived');
        const first = n.nodes[0];
        expect(first, n.name).toBeDefined();
        if (first !== undefined) expect(n.name).toBe(`~${nodeKey(first)}`);
      }
      const direct = n.links.filter((l) => l.type === 'potentialConnector').map((l) => l.name);
      expect(sortedStrings(new Set(direct))).toEqual(sortedStrings(n.potentials));
    }
  });

  it('Knotengruppen entsprechen genau nets aus devices.json (ref:Anschluss → Kennzeichen:Anschluss)', () => {
    const { refs, placement, pageIndex } = resolveSchematic(sc);
    const toNode = (node: string): string => {
      const colon = node.lastIndexOf(':');
      const info = refs.get(node.slice(0, colon));
      return `-${info?.productCode ?? '?'}:${node.slice(colon + 1)}`;
    };
    const expected = sc.devices.nets.map((n) => n.nodes.map(toNode).sort().join(' ')).sort();
    const actual = nl.nets.map((n) => n.nodes.map(nodeKey).sort().join(' ')).sort();
    expect(actual).toEqual(expected);
    // Symbolschlüssel und Seite je Knoten passen zur Platzierung der ref.
    const byKey = new Map<string, { symbol: string; page: string }>();
    for (const n of sc.devices.nets) {
      for (const node of n.nodes) {
        const ref = node.slice(0, node.lastIndexOf(':'));
        const p = placement.get(ref);
        byKey.set(toNode(node), {
          symbol: refs.get(ref)?.key ?? '?',
          page: `/${String(pageIndex.get(p?.page ?? '') ?? '?')}`,
        });
      }
    }
    for (const n of nl.nets) {
      for (const node of n.nodes) {
        expect({ symbol: node.symbol, page: node.page }, nodeKey(node)).toEqual(
          byKey.get(nodeKey(node)),
        );
        expect(node.occurrence, nodeKey(node)).toBeUndefined();
        expect(node.position, nodeKey(node)).toBeUndefined();
      }
    }
  });

  it('unconnected = alle Anschlüsse, die in keinem Netz vorkommen', () => {
    const refs = symbolRefs(sc.devices);
    const used = new Set(sc.devices.nets.flatMap((n) => n.nodes));
    const open: string[] = [];
    for (const [ref, info] of refs) {
      for (const c of symbolByKey(info.key).connections) {
        if (!used.has(`${ref}:${c.defaultName}`))
          open.push(`-${info.productCode}:${c.defaultName}`);
      }
    }
    expect(nl.unconnected.map(nodeKey).sort()).toEqual(open.sort());
  });

  it('Leitungen und Verbinder je Netz stimmen mit der Schaltplanbeschreibung überein', () => {
    const { end, pageIndex } = resolveSchematic(sc);
    const pageOf = (ref: string) => `/${String(pageIndex.get(ref) ?? '?')}`;
    const g = new Groups();
    for (const w of sc.schematic.wires) g.union(end(w.from).key, end(w.to).key);
    const first = new Map<string, string>();
    const join = (k: string, ref: string) => {
      const f = first.get(k);
      if (f === undefined) first.set(k, ref);
      else g.union(`obj:${f}`, `obj:${ref}`);
    };
    for (const c of sc.schematic.continuations) join(`X:${c.name}`, c.ref);
    for (const c of sc.schematic.potentialConnectors) join(`P:${c.potential}`, c.ref);
    // Netz der Netzliste über einen beliebigen Knoten → Wurzel im Schaltplan
    const devToRef = new Map<string, string>();
    for (const n of sc.devices.nets) {
      for (const node of n.nodes) {
        const colon = node.lastIndexOf(':');
        const info = symbolRefs(sc.devices).get(node.slice(0, colon));
        devToRef.set(`-${info?.productCode ?? '?'}:${node.slice(colon + 1)}`, node);
      }
    }
    for (const n of nl.nets) {
      const firstNode = n.nodes[0];
      const pin = firstNode === undefined ? undefined : devToRef.get(nodeKey(firstNode));
      expect(pin, n.name).toBeDefined();
      const root = g.find(`pin:${pin ?? ''}`);
      const wires = sc.schematic.wires
        .filter((w) => g.find(end(w.from).key) === root)
        .map((w) =>
          JSON.stringify([pageOf(w.page), w.number ?? '', w.color ?? null, w.crossSection ?? null]),
        )
        .sort();
      const expWires = n.wires
        .map((w) => JSON.stringify([w.page, w.number, w.color, w.crossSection]))
        .sort();
      expect(expWires, n.name).toEqual(wires);
      const links = [
        ...sc.schematic.potentialConnectors
          .filter((c) => g.find(`obj:${c.ref}`) === root)
          .map((c) => `potentialConnector|${c.potential}|${pageOf(c.page)}`),
        ...sc.schematic.continuations
          .filter((c) => g.find(`obj:${c.ref}`) === root)
          .map((c) => `continuation|${c.name}|${pageOf(c.page)}`),
      ].sort();
      expect(n.links.map((l) => `${l.type}|${l.name}|${l.page}`).sort(), n.name).toEqual(links);
    }
    // Jede Leitung liegt in genau einem Netz der Netzliste.
    const total = nl.nets.reduce((sum, n) => sum + n.wires.length, 0);
    expect(total).toBe(sc.schematic.wires.length);
  });

  it('Golden (T3): buildCircuitDocument → buildNetlist → serializeNetlist bytegleich', () => {
    const built = buildCircuitDocument({
      devices: sc.devices,
      schematic: sc.schematic,
      symbolByKey: (key) => builtinLibrary.symbols.find((x) => x.key === key),
      libraryId: builtinLibrary.libraryId,
      libraryVersion: builtinLibrary.version,
      connectionGrid: builtinLibrary.connectionGrid,
    });
    expect(built.ok ? undefined : built.error).toBeUndefined();
    if (!built.ok) return;
    const state = built.value;
    const file = buildNetlist({
      state,
      connectivity: computeConnectivity(state),
      formatDevice: createDeviceDesignationFormatter(
        state.structureNodes,
        state.settings.designationStyle,
      ),
    });
    expect(serializeNetlist(file)).toBe(sc.netlistText);
  });
});
