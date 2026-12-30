import { describe, expect, it } from 'vitest';
import {
  getRequiredPoles,
  suggestArticles,
  type ArticleCandidate,
  type ArticleFunction,
} from '../../../src/index';
import expected from '../../fixtures/m14/suggest.json';
import {
  CO,
  NC,
  NO,
  article,
  assign,
  coil,
  deviceOf,
  drawnOf,
  drop,
  fn,
  joined,
  main,
  rename,
} from '../../deviceFunctions/support';
import { bench } from '../../wiring/placementHelpers';

const candidate = (
  orderNumber: string,
  functions?: readonly ArticleFunction[],
  manufacturer = 'Beispielwerk Nord',
): ArticleCandidate => ({
  article: article(orderNumber, functions, { manufacturer }),
  accessories: [],
});
const power = [coil(), main('1/2 3/4 5/6')];

/** Abnahme B5 (M14): fünf Artikel in der von Hand geschriebenen Reihenfolge. */
describe('B5: Vorschlag', () => {
  const candidates: ArticleCandidate[] = [
    {
      article: article('T-400', [...power, ...NO('13/14 23/24'), ...NC('31/32')], {
        manufacturer: 'Beispielwerk Süd',
        accessories: [{ manufacturer: '', orderNumber: 'Z-1', quantity: 1000 }],
      }),
      accessories: [article('Z-1', NO('53/54'), { manufacturer: 'Beispielwerk Süd' })],
    },
    candidate('T-20', [...power, ...NO('13/14 23/24 43/44'), ...NC('31/32')]),
    candidate('T-200', [...power, ...NO('13/14'), ...CO('21/22/24 41/42/44'), fn('lamp', 'X1/X2')]),
    candidate('T-100', [...power, ...NO('13/14 43/44'), ...NC('21/22')]),
    candidate('T-300', [...power, ...NO('13/14 23/24'), ...NC('31/32')]),
    // Diese drei dürfen nie erscheinen.
    candidate('X-1', [coil(), ...NO('13/14 23/24 33/34'), ...NC('31/32')]),
    candidate('X-2', [...power, ...NO('13/14 23/24')]),
    candidate('X-3'),
  ];

  const scene = () => {
    const b = bench('suggest');
    const k1 = deviceOf(drop(b, 'coil.contactor'));
    drop(b, 'contactor.main.3p', k1);
    drop(b, 'contact.no', k1);
    drop(b, 'contact.no', k1);
    drop(b, 'contact.nc', k1);
    return { b, k1 };
  };

  it('fünf Artikel in der Reihenfolge der Datei, unabhängig von der Reihenfolge im Stamm', () => {
    const { b, k1 } = scene();
    const required = getRequiredPoles(b.state(), k1, []);
    expect(required.map(joined)).toEqual('A1/A2 1/2 3/4 5/6 13/14 23/24 31/32'.split(' '));
    const want = expected.order.map(({ why: _why, ...row }) => row);
    for (const list of [candidates, [...candidates].reverse()]) {
      expect(
        suggestArticles(required, list).map(({ key, ...rest }) => ({
          orderNumber: key.orderNumber,
          ...rest,
        })),
      ).toEqual(want);
    }
  });

  it('am Schütz mit einem Kontakt zu viel ist genau dieser eine gefordert', () => {
    const { b, k1 } = scene();
    assign(b, k1, article('S', [...power, ...NO('13/14'), ...NC('31/32')]));
    const keep = [...b.state().articleAssignments.keys()];
    expect(getRequiredPoles(b.state(), k1, keep).map(joined)).toEqual(['23/24']);
    expect(getRequiredPoles(b.state(), k1, [])).toHaveLength(7);
    const block = candidate('B', NO('53/54 63/64'));
    expect(suggestArticles(getRequiredPoles(b.state(), k1, keep), [block])).toEqual([
      {
        key: block.article && { manufacturer: 'Beispielwerk Nord', orderNumber: 'B' },
        surplusContacts: 1,
        surplusOther: 0,
        renamed: 1,
      },
    ]);
  });

  it('zweite Darstellung der Spule fordert keine zweite Spule, gleichnamige Kontakte zählen jeder', () => {
    const { b, k1 } = scene();
    drop(b, 'coil.contactor', k1);
    const extra = drop(b, 'contact.no', k1);
    rename(b, extra.id, '13/14');
    expect(getRequiredPoles(b.state(), k1, []).map(joined)).toEqual(
      'A1/A2 1/2 3/4 5/6 13/14 23/24 31/32 13/14'.split(' '),
    );
  });

  it('kein Bedarf → kein Vorschlag', () => {
    expect(suggestArticles([], candidates)).toEqual([]);
  });
});

describe('Deckung', () => {
  const covers = (drawn: readonly ArticleFunction[], stock: readonly ArticleFunction[]): boolean =>
    suggestArticles(drawnOf(drawn), [candidate('A', stock)]).length === 1;

  it('Wechsler zuerst aus Wechslern, Schließer und Öffner aus dem Rest', () => {
    expect(covers([...NO('1/2'), ...CO('3/4/5')], [...CO('11/12/14'), ...NO('23/24')])).toBe(true);
    expect(covers([...NO('1/2'), ...CO('3/4/5')], CO('11/12/14 21/22/24'))).toBe(true);
    expect(covers([...NO('1/2'), ...NC('3/4')], CO('11/12/14'))).toBe(false);
  });

  it('mehrpolig: größte zuerst in die kleinste ausreichende Funktion', () => {
    const [two, three] = ['1/2 3/4', '1/2 3/4 5/6'];
    expect(covers([main(two), main(three)], [main(three), main(two)])).toBe(true);
    expect(covers([main(three), main(three)], [main('1/2 3/4 5/6 7/8 9/10 11/12')])).toBe(true);
    expect(covers([main(three)], [main(two), main('3/4')])).toBe(false);
    // Einpolig gezeichnet darf aus derselben Funktion kommen.
    expect(covers([main('1/2'), main(two)], [main(three)])).toBe(true);
  });
});
