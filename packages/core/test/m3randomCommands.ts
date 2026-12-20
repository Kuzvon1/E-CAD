/**
 * Zufällige Commands aus M1/M2/M3 (gültige wie ungültige) für Zufallsfolgen-Tests in core und db.
 * Ausgelagert aus m3random.test.ts, damit auch der Persistenztest in packages/db dieselbe Folge nutzt.
 */
import type {
  Command,
  DocumentState,
  EntityId,
  SymbolInstanceObject,
  WireEndTarget,
  WireObject,
} from '../src/index';
import {
  PotentialPresets,
  copyToClipboard,
  createObjects,
  createPotential,
  createPropertyEditCommand,
  deleteDevices,
  deleteObjects,
  deletePage,
  deletePotentials,
  drawWire,
  drawWires,
  duplicateObjects,
  duplicatePage,
  getAnchorCandidates,
  moveObjects,
  moveWireSegment,
  pasteObjects,
  placeContinuation,
  placePotentialConnector,
  placeSymbol,
  reconnectWireEnd,
  rerouteWires,
  setWireVertices,
  transformObjects,
  updateConnector,
  updateJunction,
  updateObjects,
  updatePotential,
  updateProjectSymbolsFromLibrary,
  updateWires,
  upsertProjectSymbol,
} from '../src/index';
import { testSymbolList } from '../src/test-support/index';
import type { Rng } from '../src/test-support/index';
import { librarySource } from './m2helpers';

const stroke = { color: null, width: null, lineType: null } as const;

function pickIds(rng: Rng, ids: readonly EntityId[], max: number): EntityId[] {
  if (ids.length === 0) return [];
  const n = rng.int(1, Math.min(max, ids.length));
  const out = new Set<EntityId>();
  for (let i = 0; i < n; i++) out.add(rng.pick(ids));
  return [...out];
}

function randomTarget(rng: Rng, state: DocumentState, pageId: EntityId): WireEndTarget {
  const point = () => ({ x: rng.int(0, 40) * 400, y: rng.int(0, 25) * 400 });
  const ids = state.getPageObjectIds(pageId);
  const roll = rng.int(0, 9);
  if (roll < 5) {
    const anchors = ids.flatMap((id) => getAnchorCandidates(state, id));
    if (anchors.length > 0) return rng.pick(anchors).end;
  } else if (roll < 7) {
    const ws = ids.filter((id) => state.pageObjects.get(id)?.kind === 'wire');
    if (ws.length > 0) return { type: 'onWire', wireId: rng.pick(ws), point: point() };
  }
  return { type: 'free', point: point() };
}

export function randomCommand(rng: Rng, state: DocumentState): Command {
  const pages = [...state.pages.keys()].sort();
  const page = rng.pick(pages);
  const objects = [...state.pageObjects.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  const objectIds = objects.map((o) => o.id);
  const onPage = objects.filter((o) => o.pageId === page).map((o) => o.id);
  const wireList = objects.filter((o): o is WireObject => o.kind === 'wire');
  const wireIds = wireList.map((w) => w.id);
  const instances = objects.filter((o): o is SymbolInstanceObject => o.kind === 'symbol');
  const junctionIds = objects.filter((o) => o.kind === 'junction').map((o) => o.id);
  const connectorIds = objects
    .filter((o) => o.kind === 'potentialConnector' || o.kind === 'continuation')
    .map((o) => o.id);
  const potentialIds = [...state.potentials.keys()].sort();
  const deviceIds = [...state.devices.keys()].sort();
  const point = () => ({ x: rng.int(0, 40) * 400, y: rng.int(0, 25) * 400 });
  const noop = deleteObjects([]);
  const kind = rng.int(0, 33);
  switch (kind) {
    case 0:
      return createObjects([{ kind: 'line', pageId: page, start: point(), end: point(), stroke }]);
    case 1:
    case 2:
      return moveObjects(pickIds(rng, onPage, 4), rng.int(-5, 5) * 400, rng.int(-5, 5) * 400);
    case 3:
      return deleteObjects(pickIds(rng, onPage, 2));
    case 4:
    case 5:
      return transformObjects({
        objectIds: pickIds(rng, onPage, 4),
        pivot: point(),
        operation: rng.bool()
          ? { type: 'rotate', quarterTurns: rng.pick([1, 2, 3] as const) }
          : { type: 'mirror', axis: rng.pick(['vertical', 'horizontal'] as const) },
      });
    case 6:
      return duplicateObjects(
        pickIds(rng, onPage, 4),
        { x: rng.int(1, 5) * 400, y: rng.int(0, 5) * 400 },
        { designation: 'renumber' },
      );
    case 7:
      return pasteObjects(copyToClipboard(state, pickIds(rng, objectIds, 5), 'p'), {
        targetPageId: page,
        position: point(),
        designation: rng.pick(['renumber', 'keep'] as const),
        projectId: rng.bool(0.7) ? 'p' : 'other',
      });
    case 8:
      return placeSymbol({
        pageId: page,
        source: librarySource(rng.pick(testSymbolList)),
        placement: {
          position: point(),
          rotation: rng.pick([0, 90_000, 180_000, 270_000] as const),
          mirrored: rng.bool(),
        },
        device: rng.bool(0.3) ? { type: 'none' } : { type: 'new' },
      });
    case 9:
      return deviceIds.length > 0 ? deleteDevices([rng.pick(deviceIds)]) : noop;
    case 10: {
      const ps = rng.pick(
        [...state.projectSymbols.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
      );
      const shift = rng.bool();
      const definition = {
        ...ps.definition,
        revision: ps.definition.revision + 1,
        connections: rng.bool(0.3)
          ? ps.definition.connections.slice(1)
          : ps.definition.connections.map((c) =>
              shift ? { ...c, position: { x: c.position.x, y: c.position.y + 400 } } : c,
            ),
      };
      return rng.bool()
        ? upsertProjectSymbol({ ...ps, definition })
        : updateProjectSymbolsFromLibrary([
            { projectSymbolId: ps.id, libraryVersion: '9.9.9', definition },
          ]);
    }
    case 11: {
      if (instances.length === 0) return noop;
      const inst = rng.pick(instances);
      return updateObjects([{ id: inst.id, patch: { position: point() } }]);
    }
    case 12: {
      if (instances.length === 0) return noop;
      const r = createPropertyEditCommand(
        {
          type: 'objects',
          ids: pickIds(
            rng,
            instances.map((i) => i.id),
            2,
          ),
        },
        [{ key: 'symbol.rotation', value: rng.pick([0, 90_000, 180_000, 270_000]) }],
      );
      return r.ok ? r.value : noop;
    }
    case 13:
      return rng.bool(0.6) ? duplicatePage(page) : pages.length > 1 ? deletePage(page) : noop;
    case 14:
    case 15:
    case 16:
    case 17:
      return drawWire({
        pageId: page,
        from: randomTarget(rng, state, page),
        to: randomTarget(rng, state, page),
        ...(rng.bool(0.2) ? { vertices: [point()] } : {}),
        ...(rng.bool(0.3) ? { attributes: { color: rng.pick(['BK', 'BU', 'GNYE']) } } : {}),
      });
    case 18:
      return drawWires([
        { pageId: page, from: randomTarget(rng, state, page), to: randomTarget(rng, state, page) },
        { pageId: page, from: randomTarget(rng, state, page), to: randomTarget(rng, state, page) },
      ]);
    case 19:
      return wireIds.length > 0
        ? updateWires(pickIds(rng, wireIds, 3), {
            attributes: rng.bool()
              ? { number: String(rng.int(0, 9)) }
              : { crossSection: rng.pick([750, 1500, null]) },
            ...(rng.bool(0.3) ? { routing: rng.pick(['auto', 'manual'] as const) } : {}),
          })
        : noop;
    case 20:
      return wireIds.length > 0
        ? moveWireSegment(rng.pick(wireIds), rng.int(0, 3), rng.int(-3, 3) * 400)
        : noop;
    case 21:
      return wireIds.length > 0 ? setWireVertices(rng.pick(wireIds), [point(), point()]) : noop;
    case 22:
      return wireIds.length > 0 ? rerouteWires(pickIds(rng, wireIds, 3)) : noop;
    case 23:
    case 24: {
      if (wireList.length === 0) return noop;
      const w = rng.pick(wireList);
      return reconnectWireEnd(w.id, rng.bool() ? 'from' : 'to', randomTarget(rng, state, w.pageId));
    }
    case 25:
      return junctionIds.length > 0
        ? updateJunction(rng.pick(junctionIds), {
            style: rng.pick(['auto', 'dot', 'plain'] as const),
          })
        : noop;
    case 26: {
      const preset = rng.pick(PotentialPresets);
      const existing = state.findPotentialByName(preset.name);
      return placePotentialConnector({
        pageId: page,
        position: point(),
        direction: rng.pick(['up', 'right', 'down', 'left'] as const),
        potential:
          existing !== undefined && rng.bool(0.7)
            ? { type: 'existing', potentialId: existing.id }
            : { type: 'new', definition: preset },
      });
    }
    case 27:
      return placeContinuation({
        pageId: page,
        position: point(),
        direction: rng.pick(['up', 'right', 'down', 'left'] as const),
        name: `X${String(rng.int(1, 4))}`,
      });
    case 28:
      return connectorIds.length > 0
        ? updateConnector(rng.pick(connectorIds), {
            direction: rng.pick(['up', 'right', 'down', 'left'] as const),
          })
        : noop;
    case 29:
      return createPotential({ ...rng.pick(PotentialPresets), name: `P${String(rng.int(1, 20))}` });
    case 30:
      return potentialIds.length > 0
        ? updatePotential(rng.pick(potentialIds), { name: `Q${String(rng.int(1, 20))}` })
        : noop;
    case 31:
      return potentialIds.length > 0 ? deletePotentials([rng.pick(potentialIds)]) : noop;
    case 32: {
      if (wireIds.length === 0) return noop;
      const r = createPropertyEditCommand({ type: 'objects', ids: pickIds(rng, wireIds, 3) }, [
        { key: 'wire.color', value: rng.pick(['BK', 'RD', '']) },
      ]);
      return r.ok ? r.value : noop;
    }
    default:
      return moveObjects(pickIds(rng, wireIds.length > 0 ? wireIds : onPage, 2), 400, 0);
  }
}
