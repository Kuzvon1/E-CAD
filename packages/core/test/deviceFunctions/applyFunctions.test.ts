import { expect, it } from 'vitest';
import { previewApplyFunctions } from '../../src/index';
import { NC, NO, article } from './support';

it('Vorlage auf Auswahl: ohne Angabe, gleich, abweichend; leer ist eine Angabe', () => {
  const wanted = [{ ...NO('13/14')[0], symbol: undefined }, ...NC('21/22')] as ReturnType<
    typeof NO
  >;
  const list = [
    article('A'),
    article('B', [...NO('13/14'), ...NC('21/22')]),
    article('C', [...NC('21/22'), ...NO('13/14')]),
    article('D', []),
  ];
  expect(previewApplyFunctions(list, wanted).map((p) => [p.key.orderNumber, p.status])).toEqual([
    ['A', 'set'],
    ['B', 'equal'],
    ['C', 'conflict'],
    ['D', 'conflict'],
  ]);
});
