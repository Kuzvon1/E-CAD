import { describe, expect, it } from 'vitest';
import type { DocumentState, EntityId } from '../../src/index';
import {
  buildNetlist,
  computeConnections,
  computeConnectivity,
  computeCrossReferences,
  createConnectivityEngine,
  createDocumentEditor,
  createDocumentState,
  createDeviceDesignationFormatter,
  isElectricalPage,
  serializeNetlist,
} from '../../src/index';
import {
  buildGoldenCrossReferenceDocument,
  createRng,
  createSequentialIdGenerator,
} from '../../src/test-support/index';
import { canonicalModel, createHarness } from '../crossReference/xrefHelpers';
import { must } from '../helpers';
import { randomCommand } from '../m3randomCommands';
import { disciplineCommand } from './helpers';

const golden = (): DocumentState => must(createDocumentState(buildGoldenCrossReferenceDocument()));

/** Alles, was an elektrischen Objekten zu sehen ist, samt Netzliste und Verbindungen. */
function electricalView(state: DocumentState, baseIds: readonly EntityId[]) {
  const connectivity = computeConnectivity(state);
  const netlist = serializeNetlist(
    buildNetlist({
      state,
      connectivity,
      formatDevice: createDeviceDesignationFormatter(
        state.structureNodes,
        state.settings.designationStyle,
      ),
    }),
  );
  const refs = computeCrossReferences(state);
  return {
    netlist,
    nets: connectivity.nets,
    unconnected: connectivity.unconnectedPins,
    connections: computeConnections(state, connectivity).connections,
    objects: baseIds.map((id) => [id, state.pageObjects.get(id)]),
    // `pageIndex` ist die laufende Nummer in der Seitenfolge und verschiebt sich durch zusätzliche Seiten.
    locations: baseIds.map((id) => {
      const l = refs.getLocation(id);
      return [id, l === undefined ? null : { ...l, pageIndex: undefined }];
    }),
    refs: baseIds.map((id) => [id, refs.getObjectReferences(id)]),
  };
}

describe('M11 Abnahme 3: andere Fachrichtungen verfälschen nichts Elektrisches', () => {
  it('200 Zufallsprojekte mit und ohne zusätzliche Seiten', () => {
    let representations = 0;
    let others = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const rng = createRng(11_000 + seed);
      const editor = createDocumentEditor(golden(), {
        generateId: createSequentialIdGenerator(`m11-${String(seed)}`),
        now: () => 0,
      });
      for (let i = 0; i < 12; i++) editor.execute(randomCommand(rng, editor.getState()));
      const base = editor.getState();
      const baseIds = [...base.pageObjects.values()]
        .filter((o) => isElectricalPage(base, o.pageId))
        .map((o) => o.id)
        .sort();
      for (let i = 0; i < 25; i++) {
        editor.execute(disciplineCommand(rng, editor.getState(), true));
      }
      const extended = editor.getState();
      representations += extended.pageObjects.size - base.pageObjects.size;
      others += [...computeCrossReferences(extended).devices.values()].filter(
        (d) => d.others !== undefined,
      ).length;
      expect(electricalView(extended, baseIds), `Projekt ${String(seed)}`).toEqual(
        electricalView(base, baseIds),
      );
    }
    expect(representations).toBeGreaterThan(1000);
    expect(others).toBeGreaterThan(100);
  }, 120_000);
});

describe('M11 Abnahme 4: Engines gleich der vollständigen Berechnung', () => {
  it('600 Schritte mit den neuen Seitenarten inkl. Undo/Redo', () => {
    const rng = createRng(11_004);
    const h = createHarness();
    const nets = createConnectivityEngine(h.state());
    h.editor.onStateChanged((e) => {
      nets.update(e.state, e.origin === 'reset' ? null : e.delta);
    });
    let applied = 0;
    let kindChanges = 0;
    for (let step = 0; step < 600; step++) {
      const roll = rng.int(0, 9);
      let changed: boolean;
      if (roll === 0 && h.editor.canUndo()) changed = h.editor.undo().ok;
      else if (roll === 1 && h.editor.canRedo()) changed = h.editor.redo().ok;
      else {
        const state = h.state();
        const r = h.editor.execute(
          roll < 6 ? disciplineCommand(rng, state) : randomCommand(rng, state),
        );
        changed = r.ok && r.value.changes.length > 0;
        if (
          r.ok &&
          r.value.changes.some(
            (c) => c.kind === 'page' && c.before !== null && c.after?.kind !== c.before.kind,
          )
        ) {
          kindChanges++;
        }
      }
      if (!changed) continue;
      applied++;
      const state = h.state();
      expect(JSON.stringify(canonicalModel(h.model(), state)), `Schritt ${String(step)}`).toBe(
        JSON.stringify(canonicalModel(computeCrossReferences(state), state)),
      );
      const full = computeConnectivity(state);
      const incremental = nets.get();
      expect(incremental.nets, `Schritt ${String(step)}`).toEqual(full.nets);
      expect(incremental.unconnectedPins).toEqual(full.unconnectedPins);
    }
    expect(applied).toBeGreaterThan(250);
    expect(kindChanges).toBeGreaterThan(5);
  }, 120_000);
});
