import { describe, expect, it } from 'vitest';
import type { NetlistFile } from '../../src/index';
import {
  computeConnectivity,
  naturalCompareDesignation,
  serializeNetlist,
  validateNetlistFile,
} from '../../src/index';
import { createNaturalCompare } from '../../src/connectivity/natural';
import { createRng, testSymbols } from '../../src/test-support/index';
import { CIRCUITS, netlistOf } from './circuitHelpers';
import { at, free, pin, Scenario } from './scenario';

const names = (s: Scenario) => computeConnectivity(s.state()).nets.map((n) => n.name);

describe('Verbindungsmodell – Fälle (T3-5)', () => {
  it('Kreuzung ohne Knoten verbindet nicht', () => {
    const s = new Scenario('cross');
    const p = s.page(1);
    const k1 = s.device('K1');
    const k2 = s.device('K2');
    const a = s.symbol(p, testSymbols.contactNO, k1, 4000, 2000);
    const b = s.symbol(p, testSymbols.contactNO, k2, 4000, 8000);
    const left = s.symbol(p, testSymbols.contactNO, s.device('K3'), 2000, 2000);
    const right = s.symbol(p, testSymbols.contactNO, s.device('K4'), 6000, 2000);
    // senkrecht -K1:14 → -K2:13 (x = 4000), waagerecht -K3:14 → -K4:14 über y = 5000 kreuzt sie
    s.wire(p, pin(a, 'c2'), pin(b, 'c1'));
    s.wire(p, pin(left, 'c2'), pin(right, 'c2'), [
      { x: 2000, y: 5000 },
      { x: 6000, y: 5000 },
    ]);
    const nl = netlistOf(s.state());
    expect(nl.nets.map((n) => n.nodes.map((x) => `${x.device ?? ''}:${x.connection}`))).toEqual([
      ['-K1:14', '-K2:13'],
      ['-K3:14', '-K4:14'],
    ]);
  });

  it('Unterbrechungsstellen gleichen Namens auf 3 Seiten = 1 Netz', () => {
    const s = new Scenario('cont');
    const pages = [s.page(1), s.page(2), s.page(3)];
    pages.forEach((p, i) => {
      const c = s.symbol(p, testSymbols.contactNO, s.device(`K${String(i + 1)}`), 4000, 4000);
      const x = s.continuation(p, 'X7', 1200, 4000);
      s.wire(p, at(x), pin(c, 'c1'));
    });
    const state = s.state();
    const model = computeConnectivity(state);
    expect(model.nets).toHaveLength(1);
    const net = model.nets[0];
    expect(net?.name).toBe('X7');
    expect(net?.nameSource).toBe('continuation');
    expect(net?.pageIds).toEqual(pages.map((p) => p.id));
    expect(net?.connectorIds).toHaveLength(3);
    const nl = netlistOf(state);
    expect(nl.nets[0]?.links.map((l) => `${l.name}${l.page}`)).toEqual(['X7/1', 'X7/2', 'X7/3']);
  });

  it('Verbinder L1 und N im selben Netz → Name `L1 | N`, beide direkt (Kurzschluss)', () => {
    const s = new Scenario('short');
    const p = s.page(1);
    const n = s.potential('N', 'N');
    const l1 = s.potential('L1');
    const c = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    s.wire(p, at(s.connector(p, n, 4000, 1200)), pin(c, 'c1'));
    s.wire(p, at(s.connector(p, l1, 2000, 4000)), pin(c, 'c1'));
    const model = computeConnectivity(s.state());
    const net = model.nets.find((x) => x.potentialIds.length > 0);
    expect(net?.name).toBe('L1 | N');
    expect(net?.nameSource).toBe('potential');
    expect(net?.potentialIds).toEqual([l1.id, n.id]);
    const file = netlistOf(s.state());
    expect(file.nets.find((x) => x.name === 'L1 | N')?.potentials).toEqual(['L1', 'N']);
    // Unterseite des Schließers bekommt beide weitergegeben (ohne Leitung offen → kein Netz)
    expect(model.unconnectedPins).toEqual([{ objectId: c.id, connectionId: 'c2' }]);
  });

  it('Klemme verbindet beide Seiten; unverdrahtete Klemme bleibt offen', () => {
    const s = new Scenario('terminal');
    const p = s.page(1);
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 2000);
    const x1 = s.symbol(p, testSymbols.terminal, s.device('X1'), 4000, 6000);
    const k2 = s.symbol(p, testSymbols.contactNO, s.device('K2'), 4000, 9200);
    const x2 = s.symbol(p, testSymbols.terminal, s.device('X2'), 8000, 6000);
    s.wire(p, pin(k1, 'c2'), pin(x1, 'c1'));
    s.wire(p, pin(x1, 'c2'), pin(k2, 'c1'));
    const model = computeConnectivity(s.state());
    const withX1 = model.nets.filter((n) => n.pins.some((q) => q.objectId === x1.id));
    expect(withX1).toHaveLength(1);
    expect(withX1[0]?.pins).toHaveLength(4);
    expect(withX1[0]?.wireIds).toHaveLength(2);
    expect(model.netOfPin(x2.id, 'c1')).toBeUndefined();
    expect(model.unconnectedPins.filter((q) => q.objectId === x2.id)).toHaveLength(2);
    expect(netlistOf(s.state()).nets[0]?.name).toBe('~-K1:14');
  });

  it('`occurrence` bei doppelter Anschlussbezeichnung (Seite, dann y, dann x)', () => {
    const s = new Scenario('occ');
    const p1 = s.page(1);
    const p2 = s.page(2);
    const k1 = s.device('K1');
    const late = s.symbol(p2, testSymbols.contactNO, k1, 4000, 2000);
    const lower = s.symbol(p1, testSymbols.contactNO, k1, 2000, 8000);
    const upper = s.symbol(p1, testSymbols.contactNO, k1, 8000, 2000);
    for (const [pg, c] of [
      [p2, late],
      [p1, lower],
      [p1, upper],
    ] as const) {
      s.wire(pg, pin(c, 'c2'), free(c.position.x, c.position.y + 3200));
    }
    const nl = netlistOf(s.state());
    const occ = nl.nets.map((n) => [n.nodes[0]?.page, n.nodes[0]?.occurrence]);
    expect(occ).toEqual([
      ['/1', 1],
      ['/1', 2],
      ['/2', 3],
    ]);
    expect(nl.nets.map((n) => n.name)).toEqual(['~-K1:14', '~-K1:14', '~-K1:14']);
    // offene Anschlüsse `13` ebenso nummeriert
    expect(nl.unconnected.map((n) => n.occurrence)).toEqual([1, 2, 3]);
    // Position nur bei Knoten ohne Betriebsmittel
    expect(nl.unconnected.every((n) => n.position === undefined)).toBe(true);
  });

  it('Potenzialweitergabe ist gerichtet [oben → unten] und geht über mehrere Schaltglieder', () => {
    const s = new Scenario('dir');
    const p = s.page(1);
    const l1 = s.potential('L1');
    const l2 = s.potential('L2');
    const a = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    const b = s.symbol(p, testSymbols.contactNC, s.device('K2'), 4000, 8000);
    const coil = s.symbol(p, testSymbols.coil, s.device('K3'), 4000, 12_000);
    const up = s.symbol(p, testSymbols.contactNO, s.device('K4'), 12_000, 4000);
    s.wire(p, at(s.connector(p, l1, 4000, 1200)), pin(a, 'c1'));
    s.wire(p, pin(a, 'c2'), pin(b, 'c1'));
    s.wire(p, pin(b, 'c2'), pin(coil, 'c1'));
    s.wire(p, pin(coil, 'c2'), free(4000, 16_000));
    // L2 an der Unterseite von -K4: die Oberseite bekommt nichts
    s.wire(p, at(s.connector(p, l2, 12_000, 8800)), pin(up, 'c2'));
    s.wire(p, pin(up, 'c1'), free(12_000, 1200));
    const nl = netlistOf(s.state());
    const byName = new Map(nl.nets.map((n) => [n.name, n]));
    expect(byName.get('~-K1:14')?.propagatedPotentials).toEqual(['L1']);
    expect(byName.get('~-K2:22')?.propagatedPotentials).toEqual(['L1']);
    expect(byName.get('~-K3:A2')?.propagatedPotentials).toEqual([]);
    expect(byName.get('~-K4:13')?.propagatedPotentials).toEqual([]);
    expect(byName.get('L2')?.propagatedPotentials).toEqual([]);
  });

  it('Netz ohne Anschlüsse: `~` + Seite + `@x,y` des kleinsten Leitungsendes (y, dann x)', () => {
    const s = new Scenario('free');
    s.page(1);
    const p = s.page(2);
    const j = s.junction(p, 8000, 4000);
    s.wire(p, free(4000, 4000), at(j));
    s.wire(p, at(j), free(8000, 2000));
    expect(names(s)).toEqual(['~/2@8000,2000']);
  });

  it('Symbol ohne Betriebsmittel und ohne Anschlussbezeichnung: device null, `#`+ID, Position', () => {
    const s = new Scenario('earth');
    const p = s.page(1);
    const e = s.symbol(p, testSymbols.earth, null, 6000, 6000);
    s.wire(p, pin(e, 'c1'), free(6000, 2000));
    const nl = netlistOf(s.state());
    expect(nl.nets[0]?.name).toBe('~:#c1');
    expect(nl.nets[0]?.nodes).toEqual([
      {
        device: null,
        connection: '#c1',
        symbol: 'test.earth',
        page: '/1',
        position: { x: 6000, y: 6000 },
      },
    ]);
  });

  it('Verbinder ohne Leitung bildet bzw. verstärkt ein Netz (Einspeisemarke)', () => {
    const s = new Scenario('feed');
    const p1 = s.page(1);
    const p2 = s.page(2);
    const n = s.potential('N', 'N');
    s.connector(p1, n, 2000, 2000);
    const coil = s.symbol(p2, testSymbols.coil, s.device('K1'), 4000, 4000);
    const c2 = s.connector(p2, n, 4000, 8000);
    s.wire(p2, pin(coil, 'c2'), at(c2));
    const model = computeConnectivity(s.state());
    const net = model.nets.find((x) => x.name === 'N');
    expect(net?.connectorIds).toHaveLength(2);
    expect(net?.wireIds).toHaveLength(1);
    expect(net?.pageIds).toEqual([p1.id, p2.id]);
    expect(model.netOfObject(c2.id)).toBe(net);
    expect(model.netOfPin(coil.id, 'c2')).toBe(net);
    expect(model.netOfObject('unbekannt')).toBeUndefined();
  });
});

describe('Netzliste – Prüfung und Serialisierung (T3-7)', () => {
  const golden = (): NetlistFile => netlistOf(new Scenario().state());

  it('Golden-Dateien sind gültig und die Serialisierung ist ein Fixpunkt', () => {
    for (const c of CIRCUITS) {
      const r = validateNetlistFile(JSON.parse(c.netlistText));
      expect(r.ok, c.name).toBe(true);
      if (r.ok) expect(serializeNetlist(r.value)).toBe(c.netlistText);
    }
  });

  it('leeres Projekt ergibt leere Netzliste', () => {
    expect(serializeNetlist(golden())).toBe(
      '{\n  "format": "ecad-studio.netlist",\n  "formatVersion": 1,\n  "nets": [],\n  "unconnected": []\n}\n',
    );
  });

  it.each([
    ['kein Objekt', null],
    ['falsche Format-ID', { format: 'x', formatVersion: 1, nets: [], unconnected: [] }],
    [
      'falsche Version',
      { format: 'ecad-studio.netlist', formatVersion: 2, nets: [], unconnected: [] },
    ],
    ['fehlendes Feld', { format: 'ecad-studio.netlist', formatVersion: 1, nets: [] }],
    [
      'unbekanntes Feld',
      { format: 'ecad-studio.netlist', formatVersion: 1, nets: [], unconnected: [], x: 1 },
    ],
    [
      'nets kein Array',
      { format: 'ecad-studio.netlist', formatVersion: 1, nets: {}, unconnected: [] },
    ],
  ])('lehnt ab: %s', (_label, raw) => {
    const r = validateNetlistFile(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('VALIDATION_FAILED');
  });

  it('lehnt ungültige Netze, Knoten, Leitungen ab', () => {
    const base = JSON.parse(CIRCUITS[0]?.netlistText ?? '{}') as {
      nets: Record<string, unknown>[];
      unconnected: unknown[];
    };
    const mutate = (fn: (copy: typeof base) => void) => {
      const copy = JSON.parse(JSON.stringify(base)) as typeof base;
      fn(copy);
      return validateNetlistFile(copy).ok;
    };
    expect(mutate(() => undefined)).toBe(true);
    expect(mutate((c) => Object.assign(c.nets[0] ?? {}, { nameSource: 'x' }))).toBe(false);
    expect(
      mutate((c) => {
        const w = (c.nets[0]?.['wires'] as Record<string, unknown>[])[0];
        if (w) w['color'] = 'GNGN';
      }),
    ).toBe(false);
    expect(
      mutate((c) => {
        const w = (c.nets[0]?.['wires'] as Record<string, unknown>[])[0];
        if (w) w['crossSection'] = 0;
      }),
    ).toBe(false);
    expect(
      mutate((c) => {
        const n = (c.nets[0]?.['nodes'] as Record<string, unknown>[])[0];
        if (n) n['occurrence'] = 0;
      }),
    ).toBe(false);
    expect(
      mutate((c) => {
        const l = (c.nets[0]?.['links'] as Record<string, unknown>[])[0];
        if (l) l['type'] = 'junction';
      }),
    ).toBe(false);
    expect(mutate((c) => c.unconnected.push({ device: null, connection: 'x' }))).toBe(false);
  });
});

describe('Natürlicher Vergleich', () => {
  it('entspricht naturalCompareDesignation (Zufallstexte)', () => {
    const rng = createRng(4711);
    const alphabet = ['0', '1', '2', '9', '00', 'A', 'K', 'a', '-', '~', ':', '.', '/', ' ', 'Ä'];
    const text = () => Array.from({ length: rng.int(0, 6) }, () => rng.pick(alphabet)).join('');
    const nat = createNaturalCompare();
    const sign = (x: number) => Math.sign(x);
    for (let i = 0; i < 5000; i++) {
      const a = text();
      const b = text();
      expect(sign(nat(a, b)), `${a} | ${b}`).toBe(sign(naturalCompareDesignation(a, b)));
    }
  });
});
