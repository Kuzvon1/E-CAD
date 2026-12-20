import {
  approximateTextMetrics,
  computeCrossReferences,
  createDocumentState,
  hitTestCrossReference,
  layoutCrossReferences,
} from '@ecad/core';
import { buildGoldenCrossReferenceDocument } from '@ecad/core/test-support';
import { BuiltinIds, type DocumentState, type PageObject } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { CrossReferenceHitIndex, crossReferenceTargetsOf } from './crossReferenceNavigation';

function golden(layerVisibility: Readonly<Record<string, boolean>> = {}): DocumentState {
  const snapshot = buildGoldenCrossReferenceDocument();
  const state = createDocumentState({
    ...snapshot,
    layers: snapshot.layers.map((l) =>
      l.id in layerVisibility ? { ...l, visible: layerVisibility[l.id] ?? l.visible } : l,
    ),
  });
  if (!state.ok) throw new Error(state.error.code);
  return state.value;
}

function coilOf(state: DocumentState): PageObject {
  const model = computeCrossReferences(state);
  const coil = [...state.pageObjects.values()].find(
    (o) =>
      model.getObjectReferences(o.id)?.contactMirror !== null &&
      model.getObjectReferences(o.id) !== null,
  );
  if (coil === undefined) throw new Error('Spule fehlt');
  return coil;
}

describe('CrossReferenceHitIndex', () => {
  it('trifft dieselben Ziele wie core hitTestCrossReference (Raster über alle Klickbereiche)', () => {
    const state = golden();
    const model = computeCrossReferences(state);
    const index = new CrossReferenceHitIndex();
    let hits = 0;
    for (const pageId of state.pages.keys()) {
      for (const id of state.getPageObjectIds(pageId)) {
        const layout = layoutCrossReferences(state, model, id, approximateTextMetrics);
        if (layout === null) continue;
        const { minX, minY, maxX, maxY } = layout.bounds;
        for (let x = minX - 100; x <= maxX + 100; x += 50) {
          for (let y = minY - 100; y <= maxY + 100; y += 50) {
            const point = { x, y };
            const core = hitTestCrossReference(
              state,
              model,
              pageId,
              point,
              10,
              approximateTextMetrics,
            );
            const ours = index.regionAt(state, model, pageId, point, 10, approximateTextMetrics);
            expect(ours?.target ?? null).toEqual(core);
            if (ours !== null) {
              hits += 1;
              expect(x).toBeGreaterThanOrEqual(ours.box.minX - 10);
              expect(x).toBeLessThanOrEqual(ours.box.maxX + 10);
            }
          }
        }
      }
    }
    expect(hits).toBeGreaterThan(50);
  });

  it('Layer crossReferences bzw. Layer des Quellobjekts unsichtbar → keine Treffer', () => {
    const base = golden();
    const model = computeCrossReferences(base);
    const coil = coilOf(base);
    const region = layoutCrossReferences(base, model, coil.id, approximateTextMetrics)
      ?.hitRegions[0];
    if (region === undefined) throw new Error('kein Klickbereich');
    const point = {
      x: (region.box.minX + region.box.maxX) / 2,
      y: (region.box.minY + region.box.maxY) / 2,
    };
    const index = new CrossReferenceHitIndex();
    expect(
      index.regionAt(base, model, coil.pageId, point, 0, approximateTextMetrics)?.target,
    ).toEqual(region.target);
    for (const layerId of [BuiltinIds.layers.crossReferences, coil.layerId]) {
      const hidden = golden({ [layerId]: false });
      const m = computeCrossReferences(hidden);
      expect(index.regionAt(hidden, m, coil.pageId, point, 0, approximateTextMetrics)).toBeNull();
    }
  });
});

describe('crossReferenceTargetsOf', () => {
  it('Spule: alle anderen Darstellungen, je Ziel einmal (Wechsler steht im Spiegel doppelt)', () => {
    const state = golden();
    const model = computeCrossReferences(state);
    const coil = coilOf(state);
    const targets = crossReferenceTargetsOf(model, coil.id);
    const ids = targets.map((t) => t.objectId);
    expect(new Set(ids).size).toBe(ids.length);
    const device = coil.kind === 'symbol' ? coil.deviceId : null;
    const representations = [...state.pageObjects.values()].filter(
      (o) => o.kind === 'symbol' && o.deviceId === device && o.id !== coil.id,
    );
    expect(new Set(ids)).toEqual(new Set(representations.map((o) => o.id)));
  });

  it('Kontakt zeigt die Spule; Objekt ohne Querverweise → leer', () => {
    const state = golden();
    const model = computeCrossReferences(state);
    const coil = coilOf(state);
    const contact = [...state.pageObjects.values()].find(
      (o) =>
        o.kind === 'symbol' &&
        coil.kind === 'symbol' &&
        o.deviceId === coil.deviceId &&
        model.getObjectReferences(o.id)?.kind === 'deviceSecondary',
    );
    if (contact === undefined) throw new Error('Kontakt fehlt');
    expect(crossReferenceTargetsOf(model, contact.id).map((t) => t.objectId)).toEqual([coil.id]);
    expect(crossReferenceTargetsOf(model, 'gibt-es-nicht')).toEqual([]);
  });
});
