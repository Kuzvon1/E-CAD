import { describe, expect, it } from 'vitest';
import type { Command, CrossReferenceModel, DocumentState, EntityId } from '../../src/index';
import {
  assignDevice,
  computeCrossReferences,
  createPage,
  deleteObjects,
  moveObjects,
  placeContinuation,
  placeSymbol,
  sameObjectReferences,
  setMainSymbol,
  updateConnector,
  updatePage,
  updateSettings,
  updateSymbolInstance,
} from '../../src/index';
import { createRng } from '../../src/test-support/index';
import type { Rng } from '../../src/test-support/index';
import { randomCommand } from '../m3randomCommands';
import { canonicalModel, createHarness } from './xrefHelpers';

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Querverweis-relevante Commands: Zuordnen, Rolle, Platzieren mit vorhandenem Gerät, Umbenennen, Seiten. */
function xrefCommand(rng: Rng, state: DocumentState): Command {
  const pages = [...state.pages.keys()].sort(cmp);
  const page = rng.pick(pages);
  const objects = [...state.pageObjects.values()].sort((a, b) => cmp(a.id, b.id));
  const symbols = objects.filter((o) => o.kind === 'symbol');
  const connectors = objects.filter(
    (o) => o.kind === 'continuation' || o.kind === 'potentialConnector',
  );
  const devices = [...state.devices.keys()].sort(cmp);
  const projectSymbols = [...state.projectSymbols.keys()].sort(cmp);
  const point = () => ({ x: rng.int(0, 100) * 400, y: rng.int(0, 70) * 400 });
  const noop = deleteObjects([]);
  switch (rng.int(0, 11)) {
    case 0:
      return symbols.length > 0 && devices.length > 0
        ? assignDevice([rng.pick(symbols).id], { type: 'existing', deviceId: rng.pick(devices) })
        : noop;
    case 1:
      return symbols.length > 0 ? setMainSymbol(rng.pick(symbols).id) : noop;
    case 2:
      return symbols.length > 0
        ? updateSymbolInstance(rng.pick(symbols).id, {
            role: rng.pick(['main', 'secondary'] as const),
          })
        : noop;
    case 3:
    case 4:
      return placeSymbol({
        pageId: page,
        source: { type: 'project', projectSymbolId: rng.pick(projectSymbols) },
        placement: {
          position: point(),
          rotation: rng.pick([0, 90_000, 180_000, 270_000] as const),
          mirrored: rng.bool(),
        },
        device:
          devices.length > 0 && rng.bool(0.8)
            ? { type: 'existing', deviceId: rng.pick(devices) }
            : { type: 'new' },
      });
    case 5:
      return symbols.length + connectors.length > 0
        ? moveObjects(
            [rng.pick([...symbols, ...connectors]).id],
            rng.int(-20, 20) * 400,
            rng.int(-5, 5) * 400,
          )
        : noop;
    case 6: {
      const conts = connectors.filter((o) => o.kind === 'continuation');
      return conts.length > 0
        ? updateConnector(rng.pick(conts).id, { name: `X${String(rng.int(1, 3))}` })
        : placeContinuation({ pageId: page, position: point(), direction: 'left', name: 'X1' });
    }
    case 7:
      return placeContinuation({
        pageId: page,
        position: point(),
        direction: rng.pick(['up', 'right', 'down', 'left'] as const),
        name: `X${String(rng.int(1, 3))}`,
      });
    case 8:
      return updatePage(page, { number: rng.int(1, 30) });
    case 9: {
      const templates = [...state.titleBlockTemplates.keys()].sort(cmp);
      return updatePage(page, { templateId: rng.bool(0.1) ? null : rng.pick(templates) });
    }
    case 10:
      return rng.bool(0.5)
        ? updateSettings({
            crossReferences: {
              ...state.settings.crossReferences,
              contactMirror: rng.pick(['table', 'list', 'off'] as const),
              maxTargetsPerText: rng.int(1, 5),
            },
          })
        : createPage({});
    default:
      return symbols.length > 0 ? deleteObjects([rng.pick(symbols).id]) : noop;
  }
}

function changedDisplays(
  a: CrossReferenceModel,
  b: CrossReferenceModel,
  ids: Iterable<EntityId>,
): EntityId[] {
  const out: EntityId[] = [];
  for (const id of ids) {
    if (!sameObjectReferences(a.getObjectReferences(id), b.getObjectReferences(id))) out.push(id);
  }
  return out;
}

describe('Property-Test Engine (T3-3)', () => {
  it('500 zufällige Schritte inkl. Undo/Redo: engine.get() = computeCrossReferences, changedObjectIds ⊇ geänderte Anzeigen', () => {
    const rng = createRng(20_261_220_4);
    const h = createHarness();
    let prevFull = computeCrossReferences(h.state());
    let applied = 0;
    let incremental = 0;
    for (let step = 0; step < 500; step++) {
      const roll = rng.int(0, 9);
      h.mark();
      let changed: boolean;
      if (roll === 0 && h.editor.canUndo()) changed = h.editor.undo().ok;
      else if (roll === 1 && h.editor.canRedo()) changed = h.editor.redo().ok;
      else {
        const state = h.state();
        const cmd = roll < 6 ? xrefCommand(rng, state) : randomCommand(rng, state);
        const r = h.editor.execute(cmd);
        changed = r.ok && r.value.changes.length > 0;
      }
      if (!changed) continue;
      applied++;
      const state = h.state();
      const full = computeCrossReferences(state);
      expect(JSON.stringify(canonicalModel(h.model(), state)), `Schritt ${String(step)}`).toBe(
        JSON.stringify(canonicalModel(full, state)),
      );
      const u = h.since();
      if (!u.all) {
        incremental++;
        const ids = new Set<EntityId>([...state.pageObjects.keys()]);
        const missing = changedDisplays(prevFull, full, ids).filter(
          (id) => !u.changedObjectIds.has(id),
        );
        expect(missing, `Schritt ${String(step)}`).toEqual([]);
      }
      prevFull = full;
    }
    expect(applied).toBeGreaterThan(250);
    expect(incremental).toBeGreaterThan(100);
  });
});
