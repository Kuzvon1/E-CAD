import type {
  Command,
  DocumentState,
  EntityId,
  PageKind,
  RepresentationKind,
  SymbolDefinition,
  SymbolInstanceObject,
  SymbolSource,
} from '../../src/index';
import {
  createPage,
  deleteObjects,
  deletePage,
  drawWire,
  placeContinuation,
  placeSymbol,
  setMainSymbol,
  updatePage,
} from '../../src/index';
import { testSymbols, type Rng } from '../../src/test-support/index';

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export const OtherKinds = ['singleLine', 'fluid', 'process'] as const;

const definition = (
  key: string,
  representation: RepresentationKind,
  functionKind: SymbolDefinition['functionKind'],
): SymbolDefinition => ({ ...testSymbols.coil, key, representation, functionKind });

export const otherSymbols = {
  /** Einpolige Darstellung eines Schützes: Hauptfunktion. */
  single: definition('test.single.contactor', 'singleLine', 'contactorCoil'),
  fluid: definition('test.fluid.valve', 'fluid', 'fluidDirectionalValve'),
  process: definition('test.process.valve', 'process', 'processValve'),
} as const;

export const librarySource = (def: SymbolDefinition): SymbolSource => ({
  type: 'library',
  libraryId: 'ecad.test',
  libraryVersion: '1.0.0',
  connectionGrid: 400,
  definition: def,
});

export const symbolFor: Readonly<Record<(typeof OtherKinds)[number], SymbolDefinition>> = {
  singleLine: otherSymbols.single,
  fluid: otherSymbols.fluid,
  process: otherSymbols.process,
};

export const pagesOfKind = (state: DocumentState, kinds: readonly PageKind[]): EntityId[] =>
  [...state.pages.values()]
    .filter((p) => kinds.includes(p.kind))
    .map((p) => p.id)
    .sort(cmp);

export const gridPoint = (rng: Rng) => ({ x: rng.int(1, 100) * 400, y: rng.int(1, 60) * 400 });

/**
 * Zufällige Commands rund um nicht elektrische Seiten: Seiten anlegen/umstellen/löschen, Darstellungen
 * vorhandener Betriebsmittel, Linien, Unterbrechungsstellen mit denselben Namen. `keepBase` = nur Zusätze,
 * nichts Vorhandenes ändern.
 */
export function disciplineCommand(rng: Rng, state: DocumentState, keepBase = false): Command {
  const others = pagesOfKind(state, OtherKinds);
  const noop = deleteObjects([]);
  if (others.length === 0) return createPage({ kind: rng.pick(OtherKinds) });
  const pageId = rng.pick(others);
  const kind = state.pages.get(pageId)?.kind as (typeof OtherKinds)[number];
  const devices = [...state.devices.keys()].sort(cmp);
  const symbols = [...state.pageObjects.values()]
    .filter((o): o is SymbolInstanceObject => o.kind === 'symbol')
    .sort((a, b) => cmp(a.id, b.id));
  switch (rng.int(0, keepBase ? 6 : 10)) {
    case 0:
      return createPage({ kind: rng.pick(OtherKinds) });
    case 1:
    case 2:
    case 3:
      return placeSymbol({
        pageId,
        source: librarySource(symbolFor[kind]),
        placement: { position: gridPoint(rng), rotation: 0, mirrored: false },
        device:
          devices.length > 0 && rng.bool(0.85)
            ? { type: 'existing', deviceId: rng.pick(devices) }
            : { type: 'new' },
      });
    case 4:
    case 5:
      return placeContinuation({
        pageId,
        position: gridPoint(rng),
        direction: rng.pick(['up', 'right', 'down', 'left'] as const),
        name: `X${String(rng.int(1, 3))}`,
      });
    case 6: {
      const a = gridPoint(rng);
      return drawWire({
        pageId,
        from: { type: 'free', point: a },
        to: { type: 'free', point: { x: a.x + 4000, y: a.y } },
      });
    }
    case 7:
      return updatePage(rng.pick([...state.pages.keys()].sort(cmp)), {
        kind: rng.pick(['schematic', 'overview', ...OtherKinds] as const),
      });
    case 8:
      return symbols.length > 0 ? setMainSymbol(rng.pick(symbols).id) : noop;
    case 9:
      return symbols.length > 0 ? deleteObjects([rng.pick(symbols).id]) : noop;
    default:
      return rng.bool(0.3) ? deletePage(pageId) : noop;
  }
}
