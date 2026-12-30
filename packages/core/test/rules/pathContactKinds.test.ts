import { describe, expect, it } from 'vitest';
import {
  computeConnectivity,
  computeCrossReferences,
  getRequiredPoles,
  groupBySharedConnection,
  numberContacts,
  planArticleSwap,
  placeSymbol,
  proposePathContactKinds,
  resolveContactPoles,
  suggestArticles,
  swapArticle,
  type ArticleData,
  type EntityId,
  type SymbolDefinition,
  type SymbolInstanceObject,
} from '../../src/index';
import {
  CO,
  NC,
  NO,
  article,
  assign,
  deviceOf,
  fn,
  joined,
  namesOf,
  occupancy,
} from '../deviceFunctions/support';
import { def, must } from '../helpers';
import { place, symbolInstances } from '../m2helpers';
import {
  atConnector,
  atFree,
  atPin,
  bench,
  connector,
  created,
  draw,
  lib,
  netlist,
  type Bench,
} from '../wiring/placementHelpers';

declare const performance: { now(): number };

/** M14 T7: Kontaktart je Durchgang (`pathContactKinds`, ADR 0090). */

type Conn = readonly [name: string, x: number, y: number];
function symbol(
  key: string,
  conns: readonly Conn[],
  paths: readonly (readonly [string, string, 'NO' | 'NC'])[] | null,
  over: Partial<SymbolDefinition> = {},
): SymbolDefinition {
  const id = (name: string): string => `c${name}`;
  return {
    ...lib('switch.general'),
    contactKind: undefined as never,
    key,
    connections: conns.map(([name, x, y]) => ({
      id: id(name),
      position: { x, y },
      direction: y === 0 ? ('up' as const) : ('down' as const),
      defaultName: name,
      nameLabel: null,
    })),
    ...(paths === null
      ? {}
      : {
          potentialPaths: paths.map(([a, b]) => [id(a), id(b)] as const),
          pathContactKinds: paths.map((p) => p[2]),
        }),
    ...over,
  };
}
const separate: readonly Conn[] = [
  ['13', 0, 0],
  ['14', 0, 1200],
  ['21', 800, 0],
  ['22', 800, 1200],
];
/** Zwei getrennte Kontakte: Schließer 13/14, Öffner 21/22. */
const Pair = symbol('test.pair', separate, [
  ['13', '14', 'NO'],
  ['21', '22', 'NC'],
]);
/** Ein gemeinsamer Anschluss: Öffner 11/12, Schließer 11/14. */
const Shared = symbol(
  'test.shared',
  [
    ['11', 0, 0],
    ['12', -400, 1200],
    ['14', 400, 1200],
  ],
  [
    ['11', '12', 'NC'],
    ['11', '14', 'NO'],
  ],
);

const brief = (d: SymbolDefinition): string[] =>
  resolveContactPoles(d).map((p) => `${p.kind} ${p.circuit} ${p.connectionIds.join('/')}`);

let column = 0;
function put(b: Bench, d: SymbolDefinition, device?: EntityId): SymbolInstanceObject {
  column += 1;
  const placement = {
    position: { x: 2000 + column * 2000, y: 6000 },
    rotation: 0 as const,
    mirrored: false,
  };
  const target =
    device === undefined
      ? { type: 'new' as const, productCode: undefined }
      : { type: 'existing' as const, deviceId: device };
  const [id = ''] = created(b, () =>
    must(b.editor.execute(placeSymbol(place(b.pageId, d, target, { placement })))),
  );
  return def(symbolInstances(b.state()).find((o) => o.id === id));
}

describe('resolveContactPoles', () => {
  it('je Durchgang ein Pol mit seiner Art', () => {
    expect(brief(Pair)).toEqual(['NO auxiliary c13/c14', 'NC auxiliary c21/c22']);
    expect(brief(Shared)).toEqual(['NC auxiliary c11/c12', 'NO auxiliary c11/c14']);
  });

  it('ohne Angabe bleibt der Wahlschalter ohne Kontaktart ohne Pole', () => {
    expect(brief(symbol('test.none', separate, null))).toEqual([]);
  });

  it('die Angabe gilt vor Kontaktart des Symbols, Wechslerbildung und Bezeichnung', () => {
    const co: SymbolDefinition = { ...Shared, contactKind: 'CO' };
    expect(brief(co)).toEqual(brief(Shared));
    const swapped = symbol('test.swapped', separate, [
      ['13', '14', 'NC'],
      ['21', '22', 'NO'],
    ]);
    expect(brief(swapped)).toEqual(['NC auxiliary c13/c14', 'NO auxiliary c21/c22']);
    const breaker = { ...swapped, functionKind: 'powerContactNO' as const };
    expect(brief(breaker)).toEqual(['NC auxiliary c13/c14', 'NO auxiliary c21/c22']);
  });

  it('eine Funktion ohne Schaltglied bekommt auch damit keine Pole', () => {
    expect(brief({ ...Pair, functionKind: 'coil' })).toEqual([]);
  });

  it('Vorschlag: bisherige Art, Wechslerseiten, sonst Funktionsziffer', () => {
    expect(proposePathContactKinds(lib('switch.general.nc'))).toEqual(['NC']);
    expect(proposePathContactKinds(lib('contact.co')).toSorted()).toEqual(['NC', 'NO']);
    expect(proposePathContactKinds(symbol('test.none', separate, null))).toEqual(['NO', 'NC']);
    expect(proposePathContactKinds(lib('switch.selector.3pos'))).toEqual(['NO', 'NO', 'NO']);
  });

  it('Gruppen über gemeinsame Anschlüsse, auch über eine Kette', () => {
    const p = (...connectionIds: string[]) => ({ connectionIds });
    const [a, b, c, d] = [p('1', '2'), p('5', '6'), p('3', '4'), p('4', '2')];
    expect(groupBySharedConnection([a, b, c, d])).toEqual([[a, d, c], [b]]);
  });
});

describe('Zählung ohne Artikel (ADR 0081)', () => {
  const count = (definition: SymbolDefinition, occupiedNames: string[]) => {
    const r = numberContacts({ definition, connectionNames: {}, occupiedNames });
    return definition.connections.map((c) => r.connectionNames[c.id] ?? c.defaultName).join('/');
  };
  it('getrennte Kontakte zählen einzeln', () => {
    expect(count(Pair, ['13', '14', '21', '22'])).toBe('33/34/41/42');
  });
  it('ein gemeinsamer Anschluss bekommt einen Namen', () => {
    expect(count(Shared, [])).toBe('11/12/14');
    expect(count(Shared, ['11', '12', '14'])).toBe('21/22/24');
  });
});

describe('Kontaktspiegel und Netzliste', () => {
  it('Öffner und Schließer stehen in ihrer Spalte', () => {
    const b = bench('mirror');
    const main = put(b, Pair);
    put(b, Pair, deviceOf(main));
    const refs = computeCrossReferences(b.state()).getObjectReferences(main.id);
    const { auxiliary } = def(refs?.contactMirror ?? undefined);
    expect(auxiliary.no.map((e) => e.connectionNames.join('/'))).toEqual(['33/34']);
    expect(auxiliary.nc.map((e) => e.connectionNames.join('/'))).toEqual(['41/42']);
  });

  it('Potenzial geht über beide Kontakte, die Netze bleiben getrennt', () => {
    const run = (d: SymbolDefinition) => {
      const b = bench('net');
      column = 0;
      const s = put(b, d);
      const from = connector(b, 'L1', s.position.x, 4000, 'down');
      draw(b, atConnector(from), atPin(s, 'c11'));
      for (const [id, dx] of [
        ['c12', -400],
        ['c14', 400],
      ] as const) {
        draw(b, atPin(s, id), atFree(s.position.x + dx, 9200));
      }
      const connectivity = computeConnectivity(b.state());
      const netOf = (id: string) => def(connectivity.netOfPin(s.id, id));
      return { b, netOf };
    };
    const { b, netOf } = run(Shared);
    expect(netOf('c11').index).not.toBe(netOf('c12').index);
    for (const id of ['c12', 'c14']) expect(netOf(id).propagatedPotentialIds).toHaveLength(1);
    // Die Kontaktart ändert kein Netz: gleiche Netzliste wie als Wechsler.
    const { pathContactKinds: _k, ...plain } = Shared;
    expect(netlist(b.state())).toBe(netlist(run({ ...plain, contactKind: 'CO' }).b.state()));
  });
});

describe('Vorrat', () => {
  const stocked = (functions: Parameters<typeof article>[1], d: SymbolDefinition) => {
    const b = bench('stock');
    const first = put(b, d);
    assign(b, deviceOf(first), article('S', functions));
    return { b, first, device: deviceOf(first) };
  };

  it('Schließer und Öffner belegen ihre eigenen Kontakte', () => {
    const { b, device } = stocked([...NO('13/14 23/24'), ...NC('21/22')], Pair);
    expect(occupancy(b, device)).toEqual({
      drawn: ['13/14 matched', '21/22 matched'],
      free: ['23/24'],
    });
  });

  it('falsche Kontaktart fällt auf', () => {
    const { b, device } = stocked([...NC('13/14'), ...NC('21/22')], Pair);
    expect(occupancy(b, device).drawn).toEqual(['13/14 kindMismatch', '21/22 matched']);
  });

  it('das zweite Schaltzeichen bekommt die nächsten freien Kontakte seiner Art', () => {
    const { b, device } = stocked([...NO('13/14'), ...NC('21/22 31/32'), ...NO('43/44')], Pair);
    expect(namesOf(b, put(b, Pair, device).id)).toBe('43/44/31/32');
  });

  it('gemeinsamer Anschluss: beide Hälften desselben Wechslers', () => {
    const { b, device } = stocked(
      [...CO('11/12/14 21/22/24'), ...NO('33/34'), ...NC('41/42')],
      Shared,
    );
    expect(occupancy(b, device).drawn).toEqual(['11/12 matched', '11/14 matched']);
    // Einzelne 33/34 und 41/42 gäben dem gemeinsamen Anschluss zwei Namen.
    expect(namesOf(b, put(b, Shared, device).id)).toBe('21/22/24');
    expect(occupancy(b, device).free).toEqual(['33/34', '41/42']);
    // Kein Wechsler mehr: Es wird gezählt, der Vorrat bleibt unberührt.
    expect(namesOf(b, put(b, Shared, device).id)).toBe('51/52/54');
  });

  it('gemeinsamer Anschluss unten am Schaltzeichen', () => {
    const below = symbol(
      'test.below',
      [
        ['12', -400, 0],
        ['14', 400, 0],
        ['11', 0, 1200],
      ],
      [
        ['12', '11', 'NC'],
        ['14', '11', 'NO'],
      ],
    );
    const { b, device } = stocked(CO('11/12/14 21/22/24'), below);
    expect(namesOf(b, put(b, below, device).id)).toBe('22/24/21');
  });

  it('drei Stellungen: Funktionen mit gleichem gemeinsamem Namen', () => {
    const three = symbol(
      'test.three',
      [
        ['1', 0, 0],
        ['2', -400, 1200],
        ['3', 0, 1200],
        ['4', 400, 1200],
      ],
      [
        ['1', '2', 'NO'],
        ['1', '3', 'NO'],
        ['1', '4', 'NO'],
      ],
    );
    const b = bench('three');
    const device = deviceOf(put(b, lib('coil.contactor')));
    const poles = 'P/A P/B P/C'.split(' ').map((p) => fn('selectorSwitch', p, 'NO'));
    assign(b, device, article('W', [...NO('13/14 23/24 33/34'), ...poles]));
    expect(namesOf(b, put(b, three, device).id)).toBe('P/A/B/C');
  });

  it('viele gleiche Namen halten die Rechnung nicht auf', () => {
    const n = 12;
    const many = symbol(
      'test.many',
      [['1', 0, 0], ...Array.from({ length: n }, (_, i): Conn => [String(i + 2), i * 400, 1200])],
      Array.from({ length: n }, (_, i) => ['1', String(i + 2), 'NO'] as const),
    );
    const b = bench('many');
    const device = deviceOf(put(b, lib('coil.contactor')));
    const poles = Array.from({ length: n - 1 }, (_, i) =>
      fn('selectorSwitch', `P/X${String(i)}`, 'NO'),
    );
    assign(b, device, article('W', poles));
    const t = performance.now();
    put(b, many, device);
    expect(performance.now() - t).toBeLessThan(2000);
  });
});

describe('Vorschlag und Tausch', () => {
  const candidate = (a: ArticleData) => ({ article: a, accessories: [] });
  const suggested = (d: SymbolDefinition, list: ArticleData[]): string[] => {
    const b = bench('suggest');
    const device = deviceOf(put(b, d));
    return suggestArticles(getRequiredPoles(b.state(), device, []), list.map(candidate)).map(
      (s) => s.key.orderNumber,
    );
  };
  const both = article('BEIDE', [...NO('13/14'), ...NC('21/22')]);
  const twoNo = article('SCHLIESSER', NO('13/14 23/24'));
  const oneCo = article('WECHSLER', CO('11/12/14'));

  it('getrennte Kontakte: ein Schließer und ein Öffner', () => {
    expect(suggested(Pair, [twoNo, oneCo, both])).toEqual(['BEIDE']);
  });
  it('gemeinsamer Anschluss: ein Wechsler', () => {
    expect(suggested(Shared, [twoNo, both, oneCo])).toEqual(['WECHSLER']);
  });

  const swapScene = () => {
    const b = bench('swap');
    const s = put(b, Shared);
    const device = deviceOf(s);
    assign(b, device, article('ALT', CO('11/12/14')));
    const input = {
      deviceId: device,
      assignmentId: def([...b.state().articleAssignments.keys()][0]),
      article: article('NEU', CO('21/22/24')),
      accessories: [],
    };
    return { b, s, input };
  };
  it('Tausch benennt die Gruppe gemeinsam um', () => {
    const { b, s, input } = swapScene();
    const { rows } = must(planArticleSwap(b.state(), input));
    expect(rows.map((r) => `${joined(r.drawn)} ${(r.toNames ?? []).join('/')}`)).toEqual([
      '11/12 21/22',
      '11/14 21/24',
    ]);
    must(b.editor.execute(swapArticle(input)));
    expect(namesOf(b, s.id)).toBe('21/22/24');
  });
  it('ein behaltener Kontakt behält den gemeinsamen Anschluss', () => {
    const { b, s, input } = swapScene();
    must(
      b.editor.execute(swapArticle({ ...input, keepNames: [{ objectId: s.id, poleIndex: 1 }] })),
    );
    expect(namesOf(b, s.id)).toBe('11/12/14');
  });
  it('getrennte Kontakte am neuen Artikel: nicht abgedeckt statt widersprüchlich', () => {
    const { b, input } = swapScene();
    const { rows } = must(planArticleSwap(b.state(), { ...input, article: both }));
    expect(rows.map((r) => r.action)).toEqual(['uncovered', 'uncovered']);
  });
});

/**
 * Eigene Symbole ohne Kontaktart je Durchgang, aber mit einem Anschluss, der zu mehreren Kontakten gehört: eine
 * Kontaktart für alle oder ein Wechslersymbol mit mehr als zwei Ausgängen. Jeder Anschluss trägt genau einen Namen.
 */
describe('gemeinsamer Anschluss ohne Kontaktart je Durchgang', () => {
  const fan = (
    key: string,
    names: readonly string[],
    contactKind: 'NO' | 'CO',
  ): SymbolDefinition => {
    const [common = '', ...outs] = names;
    return symbol(key, [[common, 0, 0], ...outs.map((n, i): Conn => [n, i * 400, 1200])], null, {
      contactKind,
      potentialPaths: outs.map((n) => [`c${common}`, `c${n}`] as const),
    });
  };
  const twoNo = fan('test.fan.no', ['13', '14', '18'], 'NO');
  const three = fan('test.fan.co', ['11', '12', '14', '16'], 'CO');

  it('Pole wie erwartet', () => {
    expect(brief(twoNo)).toEqual(['NO auxiliary c13/c14', 'NO auxiliary c13/c18']);
    expect(brief(three)).toEqual([
      'NC auxiliary c11/c12',
      'NO auxiliary c11/c14',
      'NC auxiliary c11/c16',
    ]);
  });

  it.each([
    ['zwei Schließer', twoNo, NO('13/14 23/24 33/34 43/44')],
    ['Wechsler mit drei Ausgängen', three, [...CO('11/12/14 21/22/24'), ...NC('31/32')]],
  ] as const)('%s: kein widersprüchlicher Name aus dem Vorrat', (_name, d, functions) => {
    const b = bench('fan');
    const device = deviceOf(put(b, lib('coil.contactor')));
    assign(b, device, article('F', functions));
    const stock = new Set(functions.map((f) => f.poles.map((p) => p.join('/')).join()));
    for (let i = 0; i < 2; i++) {
      const names = namesOf(b, put(b, d, device).id).split('/');
      expect(new Set(names).size).toBe(names.length);
      // Getrennte Kontakte 13/14 und 23/24 passen nicht: Der Anschluss hieße 13 und 23. Es wird gezählt.
      const pairs = names.slice(1).map((n) => `${def(names[0])}/${n}`);
      expect(pairs.filter((p) => stock.has(p))).toEqual([]);
      expect(new Set(names.map((n) => n[0])).size).toBe(1);
    }
    expect(occupancy(b, device).drawn.filter((r) => r.includes('kindMismatch'))).toEqual([]);
  });

  it('Funktionen mit gleichem gemeinsamem Namen passen', () => {
    const b = bench('fan2');
    const device = deviceOf(put(b, lib('coil.contactor')));
    assign(b, device, article('F', [...NO('13/14'), ...NO('P/A P/B')]));
    expect(namesOf(b, put(b, twoNo, device).id)).toBe('P/A/B');
    expect(occupancy(b, device).free).toEqual(['13/14']);
  });

  it('ohne Artikel zählt der gemeinsame Anschluss einmal', () => {
    const count = (d: SymbolDefinition, occupiedNames: string[]) => {
      const r = numberContacts({ definition: d, connectionNames: {}, occupiedNames });
      return d.connections.map((c) => r.connectionNames[c.id] ?? c.defaultName).join('/');
    };
    expect(count(three, ['11', '12', '14', '16'])).toBe('21/22/24/26');
  });

  it('Vorschlag und Tausch: nur Artikel, die am gemeinsamen Anschluss gleich heißen', () => {
    const b = bench('fan3');
    const s = put(b, three);
    const device = deviceOf(s);
    const fits = article('PASST', [
      fn('selectorSwitch', '1/2', 'NC'),
      fn('selectorSwitch', '1/4', 'NO'),
      fn('selectorSwitch', '1/6', 'NC'),
    ]);
    const apart = article('GETRENNT', [...NC('11/12 31/32'), ...NO('23/24')]);
    const names = suggestArticles(
      getRequiredPoles(b.state(), device, []),
      [apart, fits].map((a) => ({ article: a, accessories: [] })),
    ).map((x) => x.key.orderNumber);
    expect(names).toEqual(['PASST']);
    const swap = (a: ArticleData) => ({
      deviceId: device,
      assignmentId: null,
      article: a,
      accessories: [],
    });
    const { rows } = must(planArticleSwap(b.state(), swap(apart)));
    expect(rows.map((r) => r.action)).toEqual(['uncovered', 'uncovered', 'uncovered']);
    must(b.editor.execute(swapArticle(swap(fits))));
    expect(namesOf(b, s.id)).toBe('1/2/4/6');
    expect(occupancy(b, device).free).toEqual([]);
  });

  it('Hauptkontakte an einem Anschluss: Vorschlag und Tausch sind sich einig', () => {
    const cam = {
      ...fan('test.fan.main', ['1', '2', '4'], 'NO'),
      functionKind: 'rotarySwitch' as const,
    };
    expect(brief(cam)).toEqual(['NO main c1/c2', 'NO main c1/c4']);
    const b = bench('fan4');
    const s = put(b, cam);
    const device = deviceOf(s);
    const poles = (order: string, names: string) =>
      article(
        order,
        names.split(' ').map((n) => fn('rotarySwitch', n, 'NO', 'main')),
      );
    const list = [poles('GETRENNT', '1/2 3/4'), poles('PASST', '1/2 1/4')];
    const required = getRequiredPoles(b.state(), device, []);
    const hits = suggestArticles(
      required,
      list.map((a) => ({ article: a, accessories: [] })),
    ).map((x) => x.key.orderNumber);
    const covered = list
      .filter((a) => {
        const input = { deviceId: device, assignmentId: null, article: a, accessories: [] };
        const plan = must(planArticleSwap(b.state(), input));
        return plan.rows.every((r) => r.action !== 'uncovered');
      })
      .map((a) => a.orderNumber);
    expect(hits).toEqual(['PASST']);
    expect(covered).toEqual(hits);
  });
});
