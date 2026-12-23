/** Werte des Vergleichs: einzelne Felder und kurze Angaben, nie JSON (M10 T7b). */
import { describe, expect, it } from 'vitest';
import type { EntityKind, RevisionFieldChange } from '../../src/index';
import { createDocumentState, RevisionChangedValue } from '../../src/index';
import { diffFields, type Entity } from '../../src/revision/fields';
import { buildRevisionStands } from '../fixtures/m10/revision/stands';
import { must } from '../helpers';

const state = must(createDocumentState(buildRevisionStands().after));

function diff(
  kind: EntityKind,
  before: Entity,
  after: Entity,
  subKind: string = kind,
): RevisionFieldChange[] {
  return diffFields([state, state], kind, subKind, before, after).map((d) => ({
    field: d.field,
    before: d.before,
    after: d.after,
  }));
}

const changed = (field: string): RevisionFieldChange => ({
  field,
  before: null,
  after: RevisionChangedValue,
});

describe('diffFields', () => {
  it('Gruppen nennen jedes geänderte Feld mit dem Gruppennamen', () => {
    expect(
      diff(
        'pageObject',
        { stroke: { color: null, width: 25, lineType: null }, label: null },
        {
          stroke: { color: null, width: 50, lineType: 'dashed' },
          label: { offset: { x: 100, y: 0 }, visible: false },
        },
        'line',
      ),
    ).toEqual([
      { field: 'strokeWidth', before: '0,25', after: '0,5' },
      { field: 'strokeLineType', before: null, after: 'dashed' },
      { field: 'labelOffset', before: null, after: '1/0' },
      { field: 'labelVisible', before: null, after: 'false' },
    ]);
    expect(
      diff(
        'cabinetPlacement',
        { mount: { type: 'notMounted' } },
        { mount: { type: 'surface', surfaceId: 'x', position: { x: 150, y: 200 }, rotation: 0 } },
      ),
    ).toEqual([
      { field: 'mountType', before: 'notMounted', after: 'surface' },
      { field: 'mountSurface', before: null, after: 'x' },
      { field: 'mountPosition', before: null, after: '1,5/2' },
      { field: 'mountRotation', before: null, after: '0' },
    ]);
  });

  it('Preis, Zubehör und Kabellänge mit Einheit', () => {
    expect(
      diff(
        'article',
        { price: null, accessories: [] },
        {
          price: { amount: 125_000, currency: 'EUR' },
          accessories: [{ manufacturer: 'M', orderNumber: '7', quantity: 2_000 }],
        },
      ),
    ).toEqual([
      { field: 'price', before: null, after: '12,5 EUR' },
      { field: 'accessories', before: null, after: 'M 7 (2)' },
    ]);
    expect(diff('cable', { length: 1_500 }, { length: 12_000 })).toEqual([
      { field: 'length', before: '1,5 m', after: '12 m' },
    ]);
  });

  it('nicht Darstellbares und unbekannte Verweise sind nur „geändert“', () => {
    expect(diff('reportTemplate', { columns: [{ key: 'a' }] }, { columns: [] })).toEqual([
      changed('columns'),
    ]);
    expect(
      diff(
        'pageObject',
        { symbolId: '00000000-0000-4000-8000-000000000001' },
        { symbolId: '00000000-0000-4000-8000-000000000002' },
        'symbol',
      ),
    ).toEqual([changed('symbol')]);
    expect(
      diff(
        'pageObject',
        { from: { type: 'free', point: { x: 0, y: 0 } } },
        { from: { type: 'free', point: { x: 1, y: 0 } } },
        'wire',
      ),
    ).toEqual([changed('from')]);
  });
});
