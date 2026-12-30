import { expect, it } from 'vitest';
import {
  NC,
  NO,
  article,
  assign,
  coil,
  deviceOf,
  drop,
  main,
  namesOf,
  occupancy,
} from '../../deviceFunctions/support';
import { bench } from '../../wiring/placementHelpers';

/** Abnahme B2 (M14): Hilfskontaktblock am voll gezeichneten Schütz. Die Regel dazu prüft B3. */
it('B2: Block mit zwei Schließern macht genau zwei frei, der dritte ist zu viel', () => {
  const b = bench('block');
  const k1 = deviceOf(drop(b, 'coil.contactor'));
  assign(b, k1, article('SCH', [coil(), main('1/2 3/4 5/6'), ...NO('13/14'), ...NC('21/22')]));
  for (const key of ['contactor.main.3p', 'contact.no', 'contact.nc']) drop(b, key, k1);
  expect(occupancy(b, k1).free).toEqual([]);
  assign(b, k1, article('BLOCK', NO('53/54 63/64')));
  expect(occupancy(b, k1).free).toEqual(['53/54', '63/64']);
  const names = [1, 2, 3].map(() => namesOf(b, drop(b, 'contact.no', k1).id));
  expect(names).toEqual(['53/54', '63/64', '33/34']);
  const { drawn, free } = occupancy(b, k1);
  expect(free).toEqual([]);
  expect(drawn.filter((d) => !d.endsWith(' matched'))).toEqual(['33/34 exceeded']);
});
