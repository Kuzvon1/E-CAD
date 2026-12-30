import { describe, expect, it } from 'vitest';
import {
  getDeviceStock,
  planArticleSwap,
  setArticleSettings,
  swapArticle,
  updateLayer,
  type ArticleData,
  type EntityId,
  type SwapArticleInput,
} from '../../../src/index';
import { expectReject, roundtrip } from '../../articlesHelpers';
import {
  CO,
  NC,
  NO,
  article,
  assign,
  coil,
  deviceOf,
  drop,
  joined,
  main,
  namesOf,
  occupancy,
  rename,
} from '../../deviceFunctions/support';
import { canon, def, must } from '../../helpers';
import { bench, type Bench } from '../../wiring/placementHelpers';

const old = article('ALT', [coil(), main('1/2 3/4 5/6'), ...NO('13/14 23/24'), ...NC('31/32')]);

function scene() {
  const b = bench('swap');
  const k1 = deviceOf(drop(b, 'coil.contactor'));
  assign(b, k1, old, { quantity: 1000 });
  const ids = ['contactor.main.3p', 'contact.no', 'contact.no', 'contact.nc'].map(
    (key) => drop(b, key, k1).id,
  );
  const assignmentId = def([...b.state().articleAssignments.keys()][0]);
  const input = (data: ArticleData, over: Partial<SwapArticleInput> = {}): SwapArticleInput => ({
    deviceId: k1,
    assignmentId,
    article: data,
    accessories: [],
    ...over,
  });
  return { b, k1, ids, assignmentId, input };
}
const plan = (b: Bench, input: SwapArticleInput) => {
  const p = must(planArticleSwap(b.state(), input));
  return {
    ...p,
    rows: p.rows.map((r) =>
      [joined(r.drawn), r.action, ...(r.toNames === null ? [] : [r.toNames.join('/')])].join(' '),
    ),
    freeAfter: p.freeAfter.map(joined),
  };
};
const names = (b: Bench, ids: readonly EntityId[]) => ids.map((id) => namesOf(b, id));

describe('Tausch', () => {
  it('Plan = Befehl: bleibt, umbenannt, nicht abgedeckt; ein Undo stellt alles her', () => {
    const { b, ids, input, assignmentId } = scene();
    const next = article('NEU', [
      coil(),
      main('1/L1 3/L2 5/L3'),
      ...NO('43/44 23/24'),
      ...NO('83/84'),
    ]);
    const p = plan(b, input(next));
    expect(p).toEqual({
      rows: [
        'A1/A2 kept',
        '1/2 renamed 1/L1',
        '3/4 renamed 3/L2',
        '5/6 renamed 5/L3',
        '13/14 renamed 43/44',
        '23/24 kept',
        '31/32 uncovered',
      ],
      freeAfter: ['83/84'],
      withoutFunctions: false,
    });
    const before = def(b.state().articleAssignments.get(assignmentId));
    roundtrip(b.editor, swapArticle(input(next)));
    expect(names(b, ids)).toEqual(['1/L1/3/L2/5/L3', '43/44', '23/24', '31/32']);
    const after = def(b.state().articleAssignments.get(assignmentId));
    expect({ ...after, articleId: '' }).toEqual({ ...before, articleId: '' });
    expect(b.state().articles.get(after.articleId)?.orderNumber).toBe('NEU');
  });

  it('bleibende Namen gehen vor: ein früher gezeichneter Kontakt nimmt keinem späteren den Namen', () => {
    const { b, ids, input } = scene();
    rename(b, def(ids[1]), '73/74');
    const next = article('NEU', [
      coil(),
      main('1/2 3/4 5/6'),
      ...NO('23/24 13/14'),
      ...NC('31/32'),
    ]);
    expect(plan(b, input(next)).rows.slice(4)).toEqual([
      '73/74 renamed 13/14',
      '23/24 kept',
      '31/32 kept',
    ]);
  });

  it('abgewählte Umbenennungen behalten ihren Namen, auch einzelne Pole', () => {
    const { b, ids, input } = scene();
    const next = article('NEU', [
      coil(),
      main('1/L1 3/L2 5/L3'),
      ...NO('43/44 53/54'),
      ...NC('61/62'),
    ]);
    must(
      b.editor.execute(
        swapArticle({
          ...input(next),
          keepNames: [
            { objectId: def(ids[0]), poleIndex: 1 },
            { objectId: def(ids[2]), poleIndex: 0 },
            { objectId: 'unbekannt', poleIndex: 0 },
          ],
        }),
      ),
    );
    expect(names(b, ids)).toEqual(['1/L1/3/4/5/L3', '43/44', '23/24', '61/62']);
  });

  it('Schließer und Öffner aus Wechslern; Wechsler am Symbol richtig herum', () => {
    const { b, k1, ids, input } = scene();
    const co = drop(b, 'contact.co', k1);
    const next = article('REL', [
      coil(),
      main('1/2 3/4 5/6'),
      ...CO('21/22/24 31/32/34 41/42/44 51/52/54'),
    ]);
    must(b.editor.execute(swapArticle(input(next))));
    // Der Wechsler hieß nach der Zählung schon 41/42/44 und der Öffner 31/32; beide behalten ihren Namen.
    expect(names(b, [...ids.slice(1), co.id])).toEqual(['21/24', '51/54', '31/32', '41/42/44']);
    expect(occupancy(b, k1).drawn.every((d) => d.endsWith(' matched'))).toBe(true);
  });

  it('ohne Angabe wird nichts umbenannt', () => {
    const { b, ids, input } = scene();
    const before = names(b, ids);
    const p = plan(b, input(article('OHNE')));
    expect(p.withoutFunctions).toBe(true);
    expect(p.rows.every((r) => r.endsWith(' kept'))).toBe(true);
    must(b.editor.execute(swapArticle(input(article('OHNE')))));
    expect(names(b, ids)).toEqual(before);
  });

  it('zusätzlich zuordnen: neue Zuordnung am Ende, Zubehör kommt mit und zählt', () => {
    const { b, k1, ids, input } = scene();
    const extra = drop(b, 'contact.nc', k1);
    expect(namesOf(b, extra.id)).toBe('41/42');
    const clip = article('Z', NC('61/62'));
    const block = article('BLOCK', NO('53/54'), {
      accessories: [{ manufacturer: '', orderNumber: 'Z', quantity: 1000 }],
    });
    const add = input(block, { assignmentId: null, accessories: [clip] });
    expect(plan(b, add)).toMatchObject({ freeAfter: ['53/54'] });
    roundtrip(b.editor, swapArticle(add));
    expect(names(b, [...ids, extra.id])).toEqual([
      '1/2/3/4/5/6',
      '13/14',
      '23/24',
      '31/32',
      '61/62',
    ]);
    const list = [...b.state().articleAssignments.values()];
    expect(list.map((a) => [a.quantity, a.variant, a.sortIndex])).toEqual([
      [1000, '', 10],
      [1000, '', 20],
    ]);
  });

  it('zusätzlich bei aktiver Variante mit eigenen Zuordnungen: zählt in dieser Variante', () => {
    const { b, k1, input } = scene();
    assign(b, k1, old, { variant: 'V2' });
    must(b.editor.execute(setArticleSettings({ activeVariant: 'V2' })));
    must(b.editor.execute(swapArticle(input(article('B', NO('53/54')), { assignmentId: null }))));
    expect([...b.state().articleAssignments.values()].map((a) => a.variant)).toEqual([
      '',
      'V2',
      'V2',
    ]);
    expect(getDeviceStock(b.state(), k1)?.poles.map(joined)).toContain('53/54');
  });

  it('Tausch in einer nicht aktiven Variante lässt alle Namen', () => {
    const { b, k1, ids, input } = scene();
    assign(b, k1, old, { variant: 'V2' });
    const other = def([...b.state().articleAssignments.values()].find((a) => a.variant === 'V2'));
    const before = names(b, ids);
    const swap = input(article('NEU', NO('43/44')), { assignmentId: other.id });
    expect(plan(b, swap).rows.every((r) => r.endsWith(' kept'))).toBe(true);
    must(b.editor.execute(swapArticle(swap)));
    expect(names(b, ids)).toEqual(before);
  });

  it('Projektkopie ohne Angabe wird um die Funktionen ergänzt, eine mit Angabe bleibt', () => {
    const { b, k1, input } = scene();
    const other = deviceOf(drop(b, 'coil.contactor'));
    assign(b, other, article('NEU', undefined, { description: 'Projekttext' }));
    const next = article('NEU', [coil(), ...NO('43/44')]);
    must(b.editor.execute(swapArticle(input(next))));
    const copy = () => def([...b.state().articles.values()].find((a) => a.orderNumber === 'NEU'));
    expect(copy()).toMatchObject({ description: 'Projekttext', functions: next.functions });
    must(b.editor.execute(swapArticle(input(article('NEU', NO('63/64'))))));
    expect(copy().functions).toEqual(next.functions);
    expect(getDeviceStock(b.state(), k1)?.poles.map(joined)).toEqual(['A1/A2', '43/44']);
  });

  it('Fehler nennen den Grund, die Vorschau meldet dasselbe', () => {
    const { b, k1, input } = scene();
    const other = deviceOf(drop(b, 'coil.contactor'));
    const cases: [SwapArticleInput, string][] = [
      [input(old, { deviceId: 'unbekannt' }), 'unknownDevice'],
      [input(old, { deviceId: other }), 'assignmentNotOnDevice'],
      [input(old, { assignmentId: 'unbekannt' }), 'assignmentNotOnDevice'],
      [input(article('')), 'invalidArticle'],
      [input(article('F', [{ ...coil(), poles: [] }])), 'invalidFunctions'],
      [input(old, { accessories: [article('')] }), 'invalidArticle'],
    ];
    for (const [bad, reason] of cases) {
      expectReject(b.editor, swapArticle(bad), reason);
      const r = planArticleSwap(b.state(), bad);
      expect(r.ok ? null : r.error.params?.['reason']).toBe(reason);
    }
    expect(k1).not.toBe(other);
  });

  it('gesperrter Layer: Umbenennen wird abgelehnt, ohne Umbenennung geht der Tausch', () => {
    const { b, ids, input } = scene();
    const symbol = def(b.state().pageObjects.get(def(ids[0])));
    must(b.editor.execute(updateLayer(symbol.layerId, { locked: true })));
    const next = article('NEU', [
      coil(),
      main('1/2 3/4 5/6'),
      ...NO('13/14 43/44'),
      ...NC('31/32'),
    ]);
    expectReject(b.editor, swapArticle(input(next)), 'layerLocked');
    must(
      b.editor.execute(
        swapArticle({ ...input(next), keepNames: [{ objectId: def(ids[2]), poleIndex: 0 }] }),
      ),
    );
  });

  it('die Vorschau ändert den Zustand nicht', () => {
    const { b, input } = scene();
    const before = canon(b.state());
    plan(b, input(article('NEU', NO('43/44'))));
    expect(canon(b.state())).toBe(before);
  });
});
