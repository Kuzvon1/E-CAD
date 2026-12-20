import { describe, expect, it } from 'vitest';
import type {
  Cable,
  ChangeSet,
  ContinuationObject,
  DocumentState,
  EntityChange,
  SymbolInstanceObject,
} from '../../src/index';
import {
  applyChangeSet,
  approximateTextMetrics,
  computeCrossReferences,
  computeObjectCrossReferences,
  computePageFrameLayout,
  createCrossReferenceEngine,
  createDocumentState,
  layoutConnector,
  layoutCrossReferences,
  layoutText,
} from '../../src/index';
import {
  buildGoldenCrossReferenceDocument,
  buildGoldenTerminalCable,
} from '../../src/test-support/index';
import { def, must } from '../helpers';
import { canonicalModel } from './xrefHelpers';

/**
 * Abnahme T4-4: Leisten- und Kabel-Betriebsmittel erzeugen/erhalten keine Querverweise (ADR 0028);
 * Review M4 N11: Randregel auch für senkrechte Verbinder.
 */

const metrics = approximateTextMetrics;

function apply(state: DocumentState, changes: EntityChange[]): DocumentState {
  return must(applyChangeSet(state, { changes }));
}

describe('Querverweise: Leisten und Kabel ausgenommen (T4-4)', () => {
  const golden = buildGoldenTerminalCable();
  const state = must(createDocumentState(golden.snapshot));

  const stripObjects = (s: DocumentState): SymbolInstanceObject[] =>
    [...s.terminalStrips.values()].flatMap((strip) =>
      s
        .getDeviceObjectIds(strip.deviceId)
        .map((id) => s.pageObjects.get(id))
        .filter((o): o is SymbolInstanceObject => o?.kind === 'symbol'),
    );

  it('Beispielprojekt: keine Querverweise und keine Gruppe an Klemmen/Steckern', () => {
    const model = computeCrossReferences(state);
    const objects = stripObjects(state);
    expect(objects.length).toBeGreaterThanOrEqual(20);
    for (const o of objects) {
      expect(model.getObjectReferences(o.id)).toBeNull();
      expect(model.getLocation(o.id)).toBeUndefined();
      expect(computeObjectCrossReferences(state, o.id)).toBeNull();
    }
    for (const strip of state.terminalStrips.values()) {
      expect(model.devices.has(strip.deviceId)).toBe(false);
    }
    // Normale Betriebsmittel behalten ihre Querverweise (Spule -K1 → Kontakte).
    const k1 = def([...state.devices.values()].find((d) => d.productCode === 'K1'));
    expect(model.devices.get(k1.id)?.secondaries.length).toBeGreaterThan(0);
  });

  it('auch mit Hauptdarstellung an einer Klemme entstehen keine Querverweise', () => {
    const first = def(stripObjects(state)[0]);
    const next = applyChangeSet(state, {
      changes: [
        { kind: 'pageObject', id: first.id, before: first, after: { ...first, role: 'main' } },
      ],
    });
    if (!next.ok) return; // Validator verbietet Hauptdarstellungen an Leisten – dann gilt die Regel trivial
    const model = computeCrossReferences(next.value);
    for (const o of stripObjects(next.value)) expect(model.getObjectReferences(o.id)).toBeNull();
  });

  it('Engine: Kabel an einem Betriebsmittel anlegen/löschen → Querverweise entfallen/kehren zurück', () => {
    const base = must(createDocumentState(buildGoldenCrossReferenceDocument()));
    const engine = createCrossReferenceEngine(base);
    const before = computeCrossReferences(base);
    const device = def(
      [...before.devices.values()].find((d) => d.main !== null && d.secondaries.length > 0),
    );
    const mainId = def(device.main).location.objectId;
    expect(before.getObjectReferences(mainId)).not.toBeNull();
    const cable: Cable = {
      id: '00000000-0000-4000-8000-0000000c0001',
      deviceId: device.deviceId,
      cableTypeId: null,
      length: null,
    };
    const add: ChangeSet = {
      changes: [{ kind: 'cable', id: cable.id, before: null, after: cable }],
    };
    const withCable = applyChangeSet(base, add);
    if (!withCable.ok) throw new Error(JSON.stringify(withCable.error));
    const update = engine.update(withCable.value, add);
    expect(update.all).toBe(false);
    expect(update.changedObjectIds.has(mainId)).toBe(true);
    expect(engine.get().getObjectReferences(mainId)).toBeNull();
    expect(canonicalModel(engine.get(), withCable.value)).toEqual(
      canonicalModel(computeCrossReferences(withCable.value), withCable.value),
    );
    const remove: ChangeSet = {
      changes: [{ kind: 'cable', id: cable.id, before: cable, after: null }],
    };
    const back = apply(withCable.value, [...remove.changes]);
    engine.update(back, remove);
    expect(canonicalModel(engine.get(), back)).toEqual(canonicalModel(before, base));
  });
});

describe('Randregel für senkrechte Verbinder (Review M4 N11)', () => {
  const base = must(createDocumentState(buildGoldenCrossReferenceDocument()));
  const x1 = def(
    [...base.pageObjects.values()].find(
      (o): o is ContinuationObject =>
        o.kind === 'continuation' && o.name === 'X1' && base.pages.get(o.pageId)?.number === 3,
    ),
  );
  const rows = def(computePageFrameLayout(base, x1.pageId)?.zones?.rows);
  const top = def(rows[0]).start;
  const bottom = def(rows.at(-1)).end;

  function place(direction: 'up' | 'down', y: number) {
    const moved: ContinuationObject = { ...x1, direction, position: { x: x1.position.x, y } };
    const s = apply(base, [{ kind: 'pageObject', id: x1.id, before: x1, after: moved }]);
    const layout = def(layoutCrossReferences(s, computeCrossReferences(s), x1.id, metrics));
    const label = def(layoutConnector(s, moved, metrics).texts[0]);
    return { layout, label: layoutText({ ...label, font: 'standard' }, metrics).bounds };
  }

  it('Mitte der Seite: Richtung unten → Querverweis über der Beschriftung (unverändert)', () => {
    const { layout, label } = place('down', (top + bottom) / 2);
    expect(layout.bounds.maxY).toBeLessThanOrEqual(Math.ceil(label.minY));
  });

  it('oberer Rand (Richtung unten): neben der Beschriftung, nicht über dem Zeichenbereich', () => {
    const { layout, label } = place('down', top + 100);
    expect(label.minY - 200 - 200).toBeLessThan(top); // dahinter wäre er außerhalb
    expect(layout.bounds.minY).toBeGreaterThanOrEqual(Math.floor(label.minY));
    expect(layout.bounds.minX).toBeGreaterThanOrEqual(Math.floor(label.maxX));
    for (const t of layout.texts) expect(t.vAlign).toBe('top');
  });

  it('unterer Rand (Richtung oben): neben der Beschriftung, nicht unter dem Zeichenbereich', () => {
    const { layout, label } = place('up', bottom - 100);
    expect(label.maxY + 200 + 200).toBeGreaterThan(bottom); // dahinter wäre er außerhalb
    // Grundlinie bündig an der Unterkante der Beschriftung (Unterlänge der Schrift ragt minimal darunter).
    for (const t of layout.texts) expect(t.position.y).toBe(Math.round(label.maxY));
    expect(layout.bounds.minY).toBeLessThan(label.maxY);
    expect(layout.bounds.minX).toBeGreaterThanOrEqual(Math.floor(label.maxX));
    for (const t of layout.texts) expect(t.vAlign).toBe('bottom');
  });
});
