import {
  approximateTextMetrics,
  BuiltinIds,
  composeChangeSets,
  createCrossReferenceEngine,
  createDocumentEditor,
  createDocumentState,
  deleteObjects,
  hitTestCrossReference,
  layoutCrossReferences,
  moveObjects,
} from '@ecad/core';
import {
  buildEmptySnapshot,
  buildGoldenCrossReferenceDocument,
  createSequentialIdGenerator,
  generatePerfSymbols,
  generatePerfWires,
} from '@ecad/core/test-support';
import type {
  ChangeSet,
  CrossReferenceModel,
  CrossReferenceUpdate,
  DocumentEditor,
  DocumentSnapshot,
  DocumentState,
  EntityId,
} from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { CrossReferenceHitIndex } from './crossReferenceNavigation';

const metrics = approximateTextMetrics;

function stateOf(snapshot: DocumentSnapshot): DocumentState {
  const state = createDocumentState(snapshot);
  if (!state.ok) throw new Error(state.error.code);
  return state.value;
}

function must<T>(result: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

/**
 * Nachbau der Anbindung in DocumentAdapter/EditorController: Engine rechnet je Zustandsänderung bzw. beim
 * Abschluss einer Transaktion, der Index bekommt jedes ChangeSet und jedes Engine-Update gemeldet.
 */
function harness(initial: DocumentState): {
  readonly editor: DocumentEditor;
  readonly index: CrossReferenceHitIndex;
  model(): CrossReferenceModel;
} {
  const editor = createDocumentEditor(initial, {
    generateId: createSequentialIdGenerator('hit-index'),
    now: () => 0,
  });
  const engine = createCrossReferenceEngine(initial);
  const index = new CrossReferenceHitIndex();
  let pending: ChangeSet | null = null;
  const flush = (state: DocumentState): CrossReferenceUpdate | null => {
    if (pending === null) return null;
    const update = engine.update(state, pending);
    pending = null;
    return update;
  };
  editor.onStateChanged((e) => {
    if (e.origin === 'reset') {
      pending = null;
      engine.update(e.state, null);
      index.clear();
      return;
    }
    pending = pending === null ? e.delta : composeChangeSets(pending, e.delta);
    const update = e.origin === 'transaction' ? null : flush(e.state);
    index.update(e.state, engine.get(), e.delta, update);
  });
  editor.onCommitted(() => {
    const state = editor.getState();
    const update = flush(state);
    if (update !== null) index.update(state, engine.get(), null, update);
  });
  return { editor, index, model: () => engine.get() };
}

/** Raster über alle Querverweise der Seite: Index = core `hitTestCrossReference` = neu aufgebauter Index. */
function expectMatchesRebuild(
  state: DocumentState,
  model: CrossReferenceModel,
  pageId: EntityId,
  index: CrossReferenceHitIndex,
): number {
  const fresh = new CrossReferenceHitIndex();
  let hits = 0;
  for (const id of state.getPageObjectIds(pageId)) {
    const layout = layoutCrossReferences(state, model, id, metrics);
    if (layout === null) continue;
    const { minX, minY, maxX, maxY } = layout.bounds;
    for (let x = minX - 100; x <= maxX + 100; x += 50) {
      for (let y = minY - 100; y <= maxY + 100; y += 50) {
        const point = { x, y };
        const ours = index.regionAt(state, model, pageId, point, 10, metrics);
        expect(ours).toEqual(fresh.regionAt(state, model, pageId, point, 10, metrics));
        expect(ours?.target ?? null).toEqual(
          hitTestCrossReference(state, model, pageId, point, 10, metrics),
        );
        if (ours !== null) hits += 1;
      }
    }
  }
  return hits;
}

describe('CrossReferenceHitIndex inkrementell (M4 Review S2)', () => {
  it('nach Verschieben, Löschen, Undo/Redo gleich dem Neuaufbau', () => {
    const initial = stateOf(buildGoldenCrossReferenceDocument());
    const h = harness(initial);
    const model0 = h.model();
    // Seite mit den meisten Querverweisen (Spulen mit Kontaktspiegel)
    const pageId = [...initial.pages.keys()]
      .map((id) => ({
        id,
        n: initial.getPageObjectIds(id).filter((o) => model0.getObjectReferences(o) !== null)
          .length,
      }))
      .sort((a, b) => b.n - a.n)[0]?.id;
    if (pageId === undefined) throw new Error('keine Seite');
    const onPage = initial
      .getPageObjectIds(pageId)
      .filter((id) => model0.getObjectReferences(id) !== null);
    const coil = onPage.find(
      (id) => (model0.getObjectReferences(id)?.contactMirror ?? null) !== null,
    );
    if (coil === undefined) throw new Error('keine Spule auf der Seite');
    const device = initial.pageObjects.get(coil);
    const contacts = [...initial.pageObjects.values()]
      .filter(
        (o) =>
          o.kind === 'symbol' &&
          device?.kind === 'symbol' &&
          o.deviceId === device.deviceId &&
          o.id !== coil,
      )
      .map((o) => o.id);
    const contactElsewhere = contacts.find((id) => initial.pageObjects.get(id)?.pageId !== pageId);
    const other = onPage.find((id) => id !== coil);

    const check = (): void => {
      const hits = expectMatchesRebuild(h.editor.getState(), h.model(), pageId, h.index);
      expect(hits).toBeGreaterThan(0);
    };
    check(); // Index aufgebaut, ab hier inkrementell

    // Spule ziehen (Transaktion mit Zwischenschritten, Engine erst beim Abschluss)
    const tx = must(h.editor.beginTransaction('move'));
    must(tx.execute(moveObjects([coil], 1_000, 0)));
    must(tx.execute(moveObjects([coil], 1_000, 500)));
    must(tx.commit());
    check();

    // Kontakt auf anderer Seite verschieben → Spiegel der Spule ändert sich (changedObjectIds)
    if (contactElsewhere !== undefined) {
      must(h.editor.execute(moveObjects([contactElsewhere], 4_000, 0)));
      check();
    }
    // Kontakt löschen, anderes Objekt der Seite löschen
    const toDelete = [contacts[0], other].filter((id): id is EntityId => id !== undefined);
    must(h.editor.execute(deleteObjects(toDelete)));
    check();
    // Spule löschen, dann alles zurück und wieder vor
    must(h.editor.execute(deleteObjects([coil])));
    check();
    for (let i = 0; i < 4; i++) {
      must(h.editor.undo());
      check();
    }
    must(h.editor.redo());
    check();
    // Abgebrochene Transaktion
    const tx2 = must(h.editor.beginTransaction('move'));
    must(tx2.execute(moveObjects([coil], -2_000, 0)));
    tx2.rollback();
    check();
  });

  it('Layer-Sichtbarkeit und Seitenwechsel bauen neu auf', () => {
    const initial = stateOf(buildGoldenCrossReferenceDocument());
    const h = harness(initial);
    const pages = [...initial.pages.keys()];
    for (const pageId of pages) expectMatchesRebuild(initial, h.model(), pageId, h.index);
    const hidden = stateOf({
      ...buildGoldenCrossReferenceDocument(),
      layers: buildGoldenCrossReferenceDocument().layers.map((l) =>
        l.id === BuiltinIds.layers.crossReferences ? { ...l, visible: false } : l,
      ),
    });
    const page = pages[0];
    if (page === undefined) throw new Error('keine Seite');
    expect(expectMatchesRebuild(hidden, h.model(), page, h.index)).toBe(0);
  });
});

/** Perf-Seite M3/M4: 2000 Symbolinstanzen (1000 Spulen mit Kontaktspiegel, 1000 Kontakte) + 3000 Leitungen. */
function perfState(pageId: EntityId): DocumentState {
  const empty = buildEmptySnapshot({ sessionId: 'perf-hover' });
  const sym = generatePerfSymbols(pageId, 2000, 7);
  const wires = generatePerfWires(pageId, sym.objects, 3000, 7);
  return stateOf({
    ...empty,
    pages: [
      {
        id: pageId,
        kind: 'schematic',
        functionNodeId: null,
        locationNodeId: null,
        number: 1,
        title: 'Last Leitungen',
        format: 'A3',
        orientation: 'landscape',
        templateId: BuiltinIds.defaultTitleBlockTemplate,
        gridSize: null,
        fieldValues: {},
      },
    ],
    projectSymbols: sym.projectSymbols,
    devices: sym.devices,
    pageObjects: [...sym.objects, ...wires],
  });
}

describe('Benchmark Querverweis-Hover (Node, M4 Review S2)', () => {
  const pageId = '00000000-0000-4000-8000-0000000000a3';

  it('erster Hover nach einem Commit auf der Perf-Seite ≤ 2 ms (bester Lauf)', () => {
    const initial = perfState(pageId);
    const h = harness(initial);
    const symbols = initial
      .getPageObjectIds(pageId)
      .filter((id) => initial.pageObjects.get(id)?.kind === 'symbol');
    const xrefs = symbols.filter((id) => h.model().getObjectReferences(id) !== null).length;
    expect(symbols).toHaveLength(2000);
    expect(xrefs).toBeGreaterThanOrEqual(1500);
    const point = { x: 21_000, y: 14_850 };
    const hover = (index: CrossReferenceHitIndex): number => {
      const state = h.editor.getState();
      const t0 = performance.now();
      index.regionAt(state, h.model(), pageId, point, 10, metrics);
      return performance.now() - t0;
    };
    hover(h.index); // erster Aufbau

    const runs = 15;
    let incremental = Number.POSITIVE_INFINITY;
    let rebuild = Number.POSITIVE_INFINITY;
    for (let i = 0; i < runs; i++) {
      const id = symbols[(i * 131) % symbols.length];
      if (id === undefined) throw new Error('Symbol fehlt');
      // Commit wie beim Ziehen: Transaktion mit zwei Schritten, Engine beim Abschluss
      const tx = must(h.editor.beginTransaction('move'));
      must(tx.execute(moveObjects([id], 500, 0)));
      must(tx.execute(moveObjects([id], 500, 500)));
      must(tx.commit());
      incremental = Math.min(incremental, hover(h.index));
      // Vergleich: bisheriges Verhalten (Index je Zustand neu)
      rebuild = Math.min(rebuild, hover(new CrossReferenceHitIndex()));
    }
    process.stdout.write(
      `[perf] S2 erster Querverweis-Hover nach Commit (${String(xrefs)} Querverweise): inkrementell ${incremental.toFixed(3)} ms, Neuaufbau ${rebuild.toFixed(1)} ms (bester von ${String(runs)})\n`,
    );
    expect(incremental).toBeLessThanOrEqual(2);
    // Gleich dem Neuaufbau (Mitte jedes Klickbereichs; core-Abgleich über alle Punkte wäre hier zu teuer)
    const state = h.editor.getState();
    const model = h.model();
    const fresh = new CrossReferenceHitIndex();
    let compared = 0;
    for (const id of state.getPageObjectIds(pageId)) {
      for (const region of layoutCrossReferences(state, model, id, metrics)?.hitRegions ?? []) {
        const center = {
          x: (region.box.minX + region.box.maxX) / 2,
          y: (region.box.minY + region.box.maxY) / 2,
        };
        expect(h.index.regionAt(state, model, pageId, center, 10, metrics)).toEqual(
          fresh.regionAt(state, model, pageId, center, 10, metrics),
        );
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThanOrEqual(xrefs);
  });
});

describe('CrossReferenceHitIndex.objectsAt (M13)', () => {
  it('findet das Objekt auch an Linien und Zeilen ohne Sprungziel des Kontaktspiegels', () => {
    const state = stateOf(buildGoldenCrossReferenceDocument());
    const model = harness(state).model();
    const coil = [...state.pageObjects.values()].find(
      (o) => (model.getObjectReferences(o.id)?.contactMirror ?? null) !== null,
    );
    if (coil === undefined) throw new Error('keine Spule');
    const layout = layoutCrossReferences(state, model, coil.id, metrics);
    const line = layout?.graphics[0];
    if (line?.kind !== 'line') throw new Error('keine Spiegellinie');
    const index = new CrossReferenceHitIndex();
    expect(index.regionAt(state, model, coil.pageId, line.start, 0, metrics)).toBeNull();
    expect(index.objectsAt(state, model, coil.pageId, line.start, 0, metrics)).toContain(coil.id);
    expect(
      index.objectsAt(state, model, coil.pageId, { x: -5_000, y: -5_000 }, 0, metrics),
    ).toEqual([]);
  });
});
