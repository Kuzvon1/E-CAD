import { describe, expect, it } from 'vitest';
import {
  computeAllOccupancies,
  createPage,
  placeDeviceFromArticle,
  type AssignArticleInput,
  type PlaceSymbolInput,
  type SymbolInstanceObject,
} from '../../../src/index';
import { expectReject, roundtrip } from '../../articlesHelpers';
import {
  CO,
  NC,
  NO,
  article,
  coil,
  deviceOf,
  drop,
  main,
  namesOf,
  occupancy,
} from '../../deviceFunctions/support';
import { def, must } from '../../helpers';
import { place, symbolInstances } from '../../m2helpers';
import { messagesOf } from '../../rules/check/helpers';
import {
  atConnector,
  bench,
  connector,
  draw,
  lib,
  wired,
  wires,
  type Bench,
} from '../../wiring/placementHelpers';

/** Von Hand angelegt; dieselben Funktionen wie ein dreipoliger Schütz mit einem Schließer und einem Öffner. */
const contactor = article('SCH', [coil(), main('1/2 3/4 5/6'), ...NO('13/14'), ...NC('21/22')]);

const command = (
  b: Bench,
  key: string,
  data: Omit<AssignArticleInput, 'owners'>,
  over: Partial<PlaceSymbolInput> = {},
) =>
  placeDeviceFromArticle({
    place: place(b.pageId, lib(key), { type: 'new' }, over),
    article: data,
  });
const only = (b: Bench): SymbolInstanceObject => def(symbolInstances(b.state())[0]);

/** Abnahme B1 (M14): Gerät einfügen, alle Kontakte zeichnen, alles ohne Handeingabe. */
describe('B1: Durchlauf', () => {
  it('Schütz aus Artikel, dann jeder Kontakt über zwei Seiten', () => {
    const b = bench('flow');
    const placement = { position: { x: 500, y: 4000 }, rotation: 0, mirrored: false } as const;
    roundtrip(
      b.editor,
      command(b, 'coil.contactor', { article: contactor, quantity: 1000 }, { placement }),
    );
    const main1 = only(b);
    const k1 = deviceOf(main1);
    expect(main1.role).toBe('main');
    expect(b.state().devices.get(k1)?.productCode).toBe('K1');
    expect(occupancy(b, k1)).toEqual({
      drawn: ['A1/A2 matched'],
      free: ['1/2', '3/4', '5/6', '13/14', '21/22'],
    });
    must(b.editor.execute(createPage({ title: 'Zwei' })));
    const second = def([...b.state().pages.keys()].find((id) => id !== b.pageId));
    const drawn = [
      drop(b, 'contactor.main.3p', k1),
      drop({ ...b, pageId: second }, 'contact.nc', k1),
      drop({ ...b, pageId: second }, 'contact.no', k1),
    ];
    expect(drawn.map((o) => namesOf(b, o.id))).toEqual(['1/2/3/4/5/6', '21/22', '13/14']);
    expect(occupancy(b, k1)).toEqual({
      drawn: 'A1/A2 1/2 3/4 5/6 21/22 13/14'.split(' ').map((n) => `${n} matched`),
      free: [],
    });
    expect([...computeAllOccupancies(b.state()).keys()]).toEqual([k1]);
    expect(messagesOf(b.state(), 'device.duplicateConnectionName')).toEqual([]);
    const [assignment] = [...b.state().articleAssignments.values()];
    expect(assignment).toMatchObject({ quantity: 1000, owner: { kind: 'device', id: k1 } });
  });
});

describe('Gerät aus Artikel', () => {
  it('das Hauptsymbol bekommt die Namen des Artikels', () => {
    const cases = [
      ['coil.contactor', article('A', [coil('A1/A3')]), 'A1/A3'],
      ['contact.co', article('B', CO('21/22/24')), '21/22/24'],
      [
        'breaker.3p',
        article('C', [main('L1/T1 L2/T2 L3/T3', 'circuitBreaker')]),
        'L1/T1/L2/T2/L3/T3',
      ],
      ['contact.no', article('D'), '13/14'],
      ['push.no', article('E', []), '13/14'],
    ] as const;
    for (const [key, data, names] of cases) {
      const b = bench('main');
      must(b.editor.execute(command(b, key, { article: data, quantity: 1000 })));
      expect(namesOf(b, only(b).id)).toBe(names);
    }
  });

  it('Zubehör, Menge und Variante gehen an die Zuordnung', () => {
    const b = bench('acc');
    const host = article('H', [coil()], {
      accessories: [{ manufacturer: '', orderNumber: 'Z', quantity: 1000 }],
    });
    must(
      b.editor.execute(
        command(b, 'coil.contactor', {
          article: host,
          accessories: [article('Z', NO('53/54'))],
          quantity: 2000,
        }),
      ),
    );
    expect(occupancy(b, deviceOf(only(b))).free).toEqual(['A1/A2', '53/54', '53/54']);
  });

  it('Einsetzen in eine Leitung dahinter, alles in einem Undo-Schritt', () => {
    const b = bench('wire');
    const top = connector(b, 'L', 10_000, 4_000, 'down');
    const bottom = connector(b, 'N', 10_000, 14_000, 'up');
    draw(b, atConnector(top), atConnector(bottom));
    const placement = { position: { x: 10_000, y: 9_000 }, rotation: 0, mirrored: false } as const;
    const inner = command(
      b,
      'coil.contactor',
      { article: contactor, quantity: 1000 },
      { placement },
    );
    const before = b.state();
    must(b.editor.execute(wired(inner)));
    expect(wires(b.state())).toHaveLength(2);
    expect(b.state().articleAssignments.size).toBe(1);
    must(b.editor.undo());
    expect(new Map(b.state().pageObjects)).toEqual(new Map(before.pageObjects));
    expect(b.state().devices.size).toBe(0);
    expect(b.state().articles.size).toBe(0);
  });

  it('Fehler lassen den Zustand unverändert', () => {
    const b = bench('fail');
    const k1 = deviceOf(drop(b, 'coil.contactor'));
    expectReject(
      b.editor,
      placeDeviceFromArticle({
        place: place(b.pageId, lib('contact.no'), { type: 'existing', deviceId: k1 }),
        article: { article: contactor, quantity: 1000 },
      }),
      'deviceRequired',
    );
    expectReject(
      b.editor,
      command(b, 'coil.contactor', { article: contactor, quantity: 0 }),
      'invalidQuantity',
    );
  });
});
