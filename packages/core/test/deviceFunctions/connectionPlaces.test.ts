import { describe, expect, it } from 'vitest';
import {
  FunctionDefinitions,
  assignDevice,
  computeDeviceOccupancy,
  getDeviceStock,
  nameFromStock,
  placeDeviceFromArticle,
  placeSymbol,
  planArticleSwap,
  resolveContactPoles,
  swapArticle,
  type ArticleFunction,
  type EntityId,
  type SymbolDefinition,
  type SymbolInstanceObject,
} from '../../src/index';
import { builtinLibraries } from '../../../symbols/src/index';
import { createRng } from '../../src/test-support/index';
import { def, must } from '../helpers';
import { place, symbolInstances } from '../m2helpers';
import { messagesOf } from '../rules/check/helpers';
import { bench, type Bench } from '../wiring/placementHelpers';
import {
  CO,
  NC,
  NO,
  article,
  assign,
  coil,
  deviceOf,
  drop,
  fn,
  joined,
  namesOf,
  occupancy,
  rename,
} from './support';

/** Befunde K1, W1 bis W3 und N1 aus docs/reviews/M14-review.md. */

/** Alle mitgelieferten Schaltzeichen ohne Kontakte, deren Anschlüsse am Artikel stehen können. */
const plain: readonly SymbolDefinition[] = builtinLibraries
  .flatMap((l) => l.symbols)
  .filter((s) => {
    const { requiresDevice, category } = FunctionDefinitions[s.functionKind];
    const names = s.connections.map((c) => c.defaultName);
    return (
      requiresDevice &&
      category !== 'plc' &&
      category !== 'terminal' &&
      s.representation === 'multiLine' &&
      resolveContactPoles(s).length === 0 &&
      names.length > 1 &&
      !names.includes('') &&
      new Set(names).size === names.length
    );
  });
const defaultsOf = (s: SymbolDefinition): string[] => s.connections.map((c) => c.defaultName);
const whole = (s: SymbolDefinition, names: readonly string[]): ArticleFunction[] => [
  { kind: s.functionKind, contactKind: null, circuit: null, poles: [names] },
];
const last = (b: Bench): SymbolInstanceObject => def(symbolInstances(b.state()).at(-1));

const insert = (s: SymbolDefinition, functions: readonly ArticleFunction[]): string => {
  const b = bench('k1a');
  must(
    b.editor.execute(
      placeDeviceFromArticle({
        place: place(b.pageId, s, { type: 'new' }),
        article: { article: article('A', functions), quantity: 1000 },
      }),
    ),
  );
  return namesOf(b, last(b).id);
};
const drag = (s: SymbolDefinition, functions: readonly ArticleFunction[]): string => {
  const b = bench('k1b');
  const device = deviceOf(drop(b, 'contact.no'));
  assign(b, device, article('A', functions));
  const key = def(getDeviceStock(b.state(), device)?.poles[0]).key;
  must(
    b.editor.execute(
      placeSymbol(
        place(b.pageId, s, { type: 'existing', deviceId: device }, { preferredFunctions: [key] }),
      ),
    ),
  );
  return namesOf(b, last(b).id);
};
/** Symbol mit Namen zeichnen und den Plan für einen zusätzlichen Artikel nennen. */
const swap = (s: SymbolDefinition, names: string | null, functions: readonly ArticleFunction[]) => {
  const b = bench('k1c');
  must(b.editor.execute(placeSymbol(place(b.pageId, s, { type: 'new' }))));
  const o = last(b);
  if (names !== null) rename(b, o.id, names);
  const input = {
    deviceId: deviceOf(o),
    assignmentId: null,
    article: article('A', functions),
    accessories: [],
  };
  const { rows } = must(planArticleSwap(b.state(), input));
  must(b.editor.execute(swapArticle(input)));
  return { b, rows, after: namesOf(b, o.id), device: deviceOf(o) };
};

describe('K1: Anschlüsse ohne Kontakt', () => {
  it('die Bibliothek hat genug davon', () => {
    expect(plain.length).toBeGreaterThan(50);
    expect(plain.map((s) => s.key)).toEqual(
      expect.arrayContaining(['psu.1ph', 'motor.3ph.6', 'prox.ind.3w.no', 'coil.relay']),
    );
  });

  it.each(plain.map((s) => [s.key, s] as const))(
    '%s: jeder Name steht am gleichnamigen Anschluss, in welcher Reihenfolge auch immer',
    (key, s) => {
      const rng = createRng(key.length);
      const names = defaultsOf(s);
      const mixed = [...names];
      for (let i = mixed.length - 1; i > 0; i--) {
        const j = rng.int(0, i);
        [mixed[i], mixed[j]] = [def(mixed[j]), def(mixed[i])];
      }
      const want = names.join('/');
      for (const order of [[...names].reverse(), mixed]) {
        const functions = whole(s, order);
        expect(insert(s, functions)).toBe(want);
        expect(drag(s, functions)).toBe(want);
        const { b, rows, after, device } = swap(s, null, functions);
        expect(rows.map((r) => r.action)).toEqual(['kept']);
        expect(after).toBe(want);
        expect(occupancy(b, device).drawn).toEqual([`${want} matched`]);
      }
      // Ein fremder Name landet dort, wo als Einziges keiner passt.
      const at = names.length - 1;
      const one = names.map((n, i) => (i === at ? 'Q9' : n));
      const functions = whole(s, [...one].reverse());
      expect(insert(s, functions)).toBe(one.join('/'));
      expect(drag(s, functions)).toBe(one.join('/'));
      const { rows, after } = swap(s, null, functions);
      expect(rows.map((r) => [r.action, r.uncertain ?? false])).toEqual([['renamed', false]]);
      expect(after).toBe(one.join('/'));
    },
  );

  const lib = (key: string): SymbolDefinition => def(plain.find((s) => s.key === key));
  const psu = (names: string) => [fn('powerSupply', names)];

  it('Beispiele aus dem Bericht', () => {
    expect(insert(lib('psu.1ph'), psu('+/-/L/N'))).toBe('L/N/+/-');
    expect(insert(lib('motor.3ph.6'), [fn('motor', 'U1/V1/W1/U2/V2/W2')])).toBe(
      'U1/V1/W1/W2/U2/V2',
    );
    expect(insert(lib('prox.ind.3w.no'), [fn('proximitySensor', '1/3/4', null)])).toBe('1/4/3');
    const { rows, after } = swap(lib('psu.1ph'), null, psu('+/-/L1/N'));
    expect(rows).toMatchObject([{ action: 'renamed', toNames: ['L1', 'N', '+', '-'] }]);
    expect(after).toBe('L1/N/+/-');
  });

  it('Namen von Hand zählen, wo die Vorgabe des Symbols nichts sagt', () => {
    const { after, rows } = swap(lib('psu.1ph'), 'L/N/24V/0V', psu('0V/24V/N/L'));
    expect([after, rows[0]?.action]).toEqual(['L/N/24V/0V', 'kept']);
  });

  it('mehrdeutig: Reihenfolge nehmen und im Plan als unsicher kennzeichnen', () => {
    const { rows } = swap(lib('psu.1ph'), null, psu('1/2/3/4'));
    expect(rows).toMatchObject([
      { action: 'renamed', toNames: ['1', '2', '3', '4'], uncertain: true },
    ]);
    expect(swap(lib('diode'), null, [fn('diode', '1/2')]).rows[0]?.uncertain).toBe(true);
    // Zwei gleichwertige Anschlüsse haben keine falsche Seite.
    expect(swap(lib('coil.relay'), null, [coil('1/2')]).rows[0]).toMatchObject({
      action: 'renamed',
      toNames: ['1', '2'],
    });
    expect(swap(lib('coil.relay'), null, [coil('1/2')]).rows[0]?.uncertain).toBeUndefined();
  });

  it('vertauscht Gezeichnetes wird gemeldet und vom Tausch gerichtet', () => {
    const b = bench('k1d');
    const o = drop(b, 'psu.1ph');
    rename(b, o.id, '+/-/L/N');
    assign(b, deviceOf(o), article('P', psu('L/N/+/-')));
    expect(occupancy(b, deviceOf(o)).drawn).toEqual(['+/-/L/N kindMismatch']);
    expect(messagesOf(b.state(), 'article.contactKindMismatch')).toHaveLength(1);
    const { rows, after } = swap(lib('psu.1ph'), '+/-/L/N', psu('L/N/+/-'));
    expect([rows[0]?.action, after]).toEqual(['renamed', 'L/N/+/-']);
  });

  it('Spule, Leuchte und Sicherung dürfen andersherum heißen, Diode und Batterie nicht', () => {
    const status = (key: string, names: string) => {
      const b = bench('k1e');
      const o = drop(b, key);
      assign(b, deviceOf(o), article('X', whole(lib(key), defaultsOf(lib(key)))));
      rename(b, o.id, names);
      return occupancy(b, deviceOf(o)).drawn[0];
    };
    expect(status('coil.relay', 'A2/A1')).toBe('A2/A1 matched');
    expect(status('lamp', 'X2/X1')).toBe('X2/X1 matched');
    expect(status('fuse.3p', '2/1/4/3/6/5')).toBe('2/1/4/3/6/5 matched');
    expect(status('diode', 'K/A')).toBe('K/A kindMismatch');
    expect(status('battery.1cell', '-/+')).toBe('-/+ kindMismatch');
  });
});

describe('W1: vertauschter Wechsler', () => {
  const drawn = (key: string, names: string, functions: readonly ArticleFunction[]) => {
    const b = bench('w1');
    const o = drop(b, key);
    rename(b, o.id, names);
    assign(b, deviceOf(o), article('R', functions));
    const messages = messagesOf(b.state(), 'article.contactKindMismatch').length;
    return [occupancy(b, deviceOf(o)).drawn[0], messages];
  };

  it.each([
    ['contact.co', '11/14/12', '11/12/14'],
    ['contact.co', '12/11/14', '11/12/14'],
    ['contact.co.ondelay', '15/18/16', '15/16/18'],
    ['contact.co', 'COM/NO/NC', 'COM/NC/NO'],
    ['contact.co', 'P/A/B', 'P/B/A'],
    // Tippfehler auf beiden Seiten: Die Funktionsziffern sagen, was richtig ist.
    ['contact.co', '11/14/12', '11/14/12'],
  ])('%s %s am Artikel %s: gemeldet', (key, names, stock) => {
    expect(drawn(key, names, CO(stock))).toEqual([`${names} kindMismatch`, 1]);
  });

  it.each([
    ['contact.co', '11/12/14', '11/12/14'],
    ['contact.co.ondelay', '15/16/18', '15/16/18'],
    ['contact.co', 'COM/NC/NO', 'COM/NC/NO'],
    ['contact.co', 'P/B/A', 'P/B/A'],
    ['contact.co', '11/12/14', '11/14/12'],
    ['contact.co', '1/2/4', '1/2/4'],
  ])('%s %s am Artikel %s: richtig', (key, names, stock) => {
    expect(drawn(key, names, CO(stock))).toEqual([`${names} matched`, 0]);
  });

  it('Tippfehler am Artikel: der nächste Wechsler kommt trotzdem richtig herum', () => {
    const b = bench('typo');
    const k1 = deviceOf(drop(b, 'coil.relay'));
    assign(b, k1, article('R', CO('11/14/12 21/24/22 25/28/26')));
    expect(namesOf(b, drop(b, 'contact.co', k1).id)).toBe('11/12/14');
    expect(namesOf(b, drop(b, 'contact.nc', k1).id)).toBe('21/22');
    expect(namesOf(b, drop(b, 'contact.co.ondelay', k1).id)).toBe('25/26/28');
  });

  it('der Tausch richtet den Wechsler an seinem eigenen Pol', () => {
    const b = bench('w1swap');
    const o = drop(b, 'contact.co');
    rename(b, o.id, '21/24/22');
    const input = {
      deviceId: deviceOf(o),
      assignmentId: null,
      article: article('R', CO('11/12/14 21/22/24')),
      accessories: [],
    };
    expect(must(planArticleSwap(b.state(), input)).rows).toMatchObject([
      { action: 'renamed', toNames: ['21', '22', '24'] },
    ]);
  });
});

describe('W2: Tausch und zweite Darstellung', () => {
  it.each([
    ['1/2', '1/2'],
    ['A1/A2', 'A1/A2'],
  ])('Spule zweimal gezeichnet, neue Spule %s: beide heißen gleich', (stock, want) => {
    const b = bench('w2');
    const first = drop(b, 'coil.contactor');
    const second = drop(b, 'coil.contactor', deviceOf(first));
    const input = {
      deviceId: deviceOf(first),
      assignmentId: null,
      article: article('S', [coil(stock), ...NO('13/14')]),
      accessories: [],
    };
    const { rows, freeAfter } = must(planArticleSwap(b.state(), input));
    expect(new Set(rows.map((r) => r.action)).size).toBe(1);
    expect(rows.map((r) => r.action)).not.toContain('uncovered');
    expect(freeAfter.map(joined)).toEqual(['13/14']);
    must(b.editor.execute(swapArticle(input)));
    expect([first, second].map((o) => namesOf(b, o.id))).toEqual([want, want]);
  });
});

describe('W3: gemeinsamer Anschluss am Artikel', () => {
  const found = (functions: readonly ArticleFunction[], quantity = 1000): string[] => {
    const b = bench('w3');
    const s1 = deviceOf(drop(b, 'lamp'));
    assign(b, s1, article('W', functions), { quantity });
    return messagesOf(b.state(), 'article.duplicateConnectionName').map((m) =>
      String(m.params['connection']),
    );
  };
  const selector = ['1/2', '1/3', '1/4'].map((n) => fn('selectorSwitch', n, 'NO'));

  it('Wahlschalter mit drei Stellungen schweigt', () => {
    expect(found(selector)).toEqual([]);
  });
  it('gleiche Kontakte, enthaltene Kontakte und zweite Stücke werden weiter gemeldet', () => {
    expect(found([...selector, fn('selectorSwitch', '1/2', 'NO')])).not.toEqual([]);
    expect(found([...CO('11/12/14'), ...NO('11/14')])).not.toEqual([]);
    expect(found(selector, 2000)).not.toEqual([]);
    expect(found(NO('13/14 13/14'))).toEqual(['13/14']);
  });
});

describe('N1: Namen nicht abgedeckter Kontakte', () => {
  it('werden gemieden, solange ein anderer Kontakt derselben Art frei ist', () => {
    const b = bench('n1');
    const no = drop(b, 'contact.no');
    const device = deviceOf(no);
    const nc = drop(b, 'contact.nc', device);
    rename(b, no.id, '73/74');
    rename(b, nc.id, '13/14');
    const rowsFor = (names: string) =>
      must(
        planArticleSwap(b.state(), {
          deviceId: device,
          assignmentId: null,
          article: article('S', NO(names)),
          accessories: [],
        }),
      ).rows.map((r) => `${joined(r.drawn)} ${r.action} ${(r.toNames ?? []).join('/')}`);
    expect(rowsFor('13/14 23/24')).toEqual(['73/74 renamed 23/24', '13/14 uncovered ']);
    // Ohne Ausweg bleibt nur dieser Name; der Dialog weist darauf hin.
    expect(rowsFor('13/14')).toEqual(['73/74 renamed 13/14', '13/14 uncovered ']);
  });
});

describe('Folgen für die Übernahmen aus T9', () => {
  it('kein mitgeliefertes Schaltzeichen hat Kontakte mit gemeinsamem Anschluss', () => {
    for (const s of builtinLibraries.flatMap((l) => l.symbols)) {
      const ids = resolveContactPoles(s).flatMap((p) => p.connectionIds);
      expect(new Set(ids).size, s.key).toBe(ids.length);
    }
  });

  it('Name von Hand mit fremder Art belegt seinen Pol schon im selben Schritt', () => {
    const b = bench('hand');
    const k1 = deviceOf(drop(b, 'coil.contactor'));
    assign(b, k1, article('S', NO('13/14 23/24')));
    const nc = drop(b, 'contact.nc');
    rename(b, nc.id, '13/14');
    const no = drop(b, 'contact.no');
    rename(b, no.id, '33/34');
    const ids: EntityId[] = [nc.id, no.id];
    must(b.editor.execute(assignTo(ids, k1)));
    expect(ids.map((id) => namesOf(b, id))).toEqual(['13/14', '23/24']);
    expect(def(computeDeviceOccupancy(b.state(), k1)).free).toEqual([]);
  });

  it.each([
    ['contact.no', '14a/13', NO('13/14 23/24')],
    ['contact.nc', '51/52b', NC('21/22')],
  ])('%s %s stammt nicht aus dem Vorrat und bleibt', (key, names, functions) => {
    const b = bench('14a');
    const k1 = deviceOf(drop(b, 'coil.contactor'));
    assign(b, k1, article('S', functions));
    const o = drop(b, key);
    rename(b, o.id, names);
    must(b.editor.execute(assignTo([o.id], k1)));
    expect(namesOf(b, o.id)).toBe(names);
  });
});

const assignTo = (ids: readonly EntityId[], deviceId: EntityId) =>
  assignDevice(ids, { type: 'existing', deviceId });

it('Tausch, eigenes Symbol mit zwei Schließern an einem Anschluss: abgewählt bleibt die ganze Gruppe', () => {
  const base = def(builtinLibraries.flatMap((l) => l.symbols).find((s) => s.key === 'contact.co'));
  const fan: SymbolDefinition = {
    ...base,
    key: 'test.fan',
    contactKind: 'NO',
    potentialPaths: [
      ['c1', 'c2'],
      ['c1', 'c3'],
    ],
  };
  const b = bench('fan');
  must(b.editor.execute(placeSymbol(place(b.pageId, fan, { type: 'new' }))));
  const o = last(b);
  const input = {
    deviceId: deviceOf(o),
    assignmentId: null,
    article: article('F', NO('P/A P/B')),
    accessories: [],
  };
  const rows = must(planArticleSwap(b.state(), input)).rows;
  expect(rows.map((r) => r.action)).toEqual(['renamed', 'renamed']);
  must(b.editor.execute(swapArticle({ ...input, keepNames: [{ objectId: o.id, poleIndex: 0 }] })));
  expect(namesOf(b, o.id)).toBe('11/12/14');
});

describe('Zweiter Gang des Reviews', () => {
  const swapNames = (keys: readonly string[], functions: readonly ArticleFunction[]) => {
    const b = bench('w5');
    const [first = '', ...rest] = keys;
    const o = drop(b, first);
    const all = [o, ...rest.map((key) => drop(b, key, deviceOf(o)))];
    const input = {
      deviceId: deviceOf(o),
      assignmentId: null,
      article: article('A', functions),
      accessories: [],
    };
    const { freeAfter } = must(planArticleSwap(b.state(), input));
    must(b.editor.execute(swapArticle(input)));
    return { names: all.map((x) => namesOf(b, x.id)), free: freeAfter.map(joined) };
  };

  it.each<[string, string[], ArticleFunction[], string[], string[]]>([
    [
      'drei Sicherungen, drei Pole',
      ['fuse.1p', 'fuse.1p', 'fuse.1p'],
      [fn('fuse', '1/2 3/4 5/6')],
      ['1/2', '3/4', '5/6'],
      [],
    ],
    [
      'drei Leuchten, drei Funktionen',
      ['lamp', 'lamp', 'lamp'],
      ['1/2', '3/4', '5/6'].map((n) => fn('lamp', n)),
      ['1/2', '3/4', '5/6'],
      [],
    ],
    ['zwei Spulen, eine Funktion', ['coil.relay', 'coil.relay'], [coil('1/2')], ['1/2', '1/2'], []],
    [
      'drei Leuchten, zwei Funktionen: die dritte wiederholt die erste',
      ['lamp', 'lamp', 'lamp'],
      ['1/2', '3/4'].map((n) => fn('lamp', n)),
      ['1/2', '3/4', '1/2'],
      [],
    ],
  ])('W5: %s', (_title, keys, functions, names, free) => {
    expect(swapNames(keys, functions)).toEqual({ names, free });
  });

  it('W5: eine andere Spule geht vor der Wiederholung', () => {
    const b = bench('w5b');
    const first = drop(b, 'coil.relay');
    const again = drop(b, 'coil.relay', deviceOf(first));
    const other = drop(b, 'coil.relay', deviceOf(first));
    rename(b, other.id, 'B1/B2');
    const input = {
      deviceId: deviceOf(first),
      assignmentId: null,
      article: article('A', [coil('A1/A2'), coil('C1/C2')]),
      accessories: [],
    };
    must(b.editor.execute(swapArticle(input)));
    expect([first, again, other].map((o) => namesOf(b, o.id))).toEqual(['A1/A2', 'A1/A2', 'C1/C2']);
  });

  it('W6: die Vergabe nennt eine geratene Zuordnung', () => {
    const named = (functions: readonly ArticleFunction[], key: string) => {
      const b = bench('w6');
      const device = deviceOf(drop(b, 'contact.no'));
      assign(b, device, article('A', functions));
      const definition = def(plain.find((s) => s.key === key));
      return nameFromStock({
        definition,
        connectionNames: {},
        stock: def(getDeviceStock(b.state(), device)),
        occupied: [],
      }).uncertain;
    };
    expect(named([fn('proximitySensor', 'BN/BU/BK', null)], 'prox.ind.3w.no')).toBe(true);
    expect(named([fn('powerSupply', '+V/-V/L1/N1')], 'psu.1ph')).toBe(true);
    expect(named([fn('powerSupply', '+/-/L/N')], 'psu.1ph')).toBeUndefined();
  });

  const status = (key: string, names: string) => {
    const b = bench('n5');
    const o = drop(b, key);
    const own = def(plain.find((s) => s.key === key));
    assign(b, deviceOf(o), article('X', whole(own, defaultsOf(own))));
    rename(b, o.id, names);
    return occupancy(b, deviceOf(o)).drawn[0];
  };
  it('N5: ganze Pole einer Sicherung dürfen tauschen, einzelne Anschlüsse nicht', () => {
    expect(status('fuse.3p', '3/4/1/2/5/6')).toBe('3/4/1/2/5/6 matched');
    expect(status('fuse.3p', '4/3/6/5/1/2')).toBe('4/3/6/5/1/2 matched');
    expect(status('fuse.3p', '1/4/3/2/5/6')).toBe('1/4/3/2/5/6 kindMismatch');
    // Gemeinsamer Anschluss: 1 ist nicht mit einem Ausgang tauschbar.
    expect(status('switch.selector.3pos', '2/1/3/4')).toBe('2/1/3/4 kindMismatch');
  });
  it('N6: zwei Anschlüsse, bei denen die Seite zählt', () => {
    expect(status('photo.tx', '3/1')).toBe('3/1 kindMismatch');
    expect(status('motor.dc', 'A2/A1')).toBe('A2/A1 kindMismatch');
    expect(status('resistor', '2/1')).toBe('2/1 matched');
    expect(status('heater.1p', '2/1')).toBe('2/1 matched');
  });
});
