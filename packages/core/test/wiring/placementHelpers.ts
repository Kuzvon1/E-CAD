import { builtinLibrary } from '../../../symbols/src/index';
import type {
  Command,
  DocumentEditor,
  DocumentState,
  EntityId,
  PageObject,
  PlacementWiringOptions,
  PotentialType,
  SymbolPlacement,
  SymbolDefinition,
  SymbolInstanceObject,
  WireDirection,
  WireEndTarget,
  WireObject,
} from '../../src/index';
import {
  buildNetlist,
  computeConnectivity,
  createDeviceDesignationFormatter,
  drawWire,
  placeContinuation,
  placePotentialConnector,
  placeStripSymbol,
  placeSymbol,
  runRuleCheck,
  sequenceCommands,
  upsertProjectSymbol,
  serializeNetlist,
  wirePlacedObjects,
  wirePoints,
} from '../../src/index';
import { must } from '../helpers';
import { emptyEditor, place } from '../m2helpers';

export function lib(key: string): SymbolDefinition {
  const found = builtinLibrary.symbols.find((s) => s.key === key);
  if (found === undefined) throw new Error(`Symbol ${key} fehlt`);
  return found;
}

export interface Bench {
  readonly editor: DocumentEditor;
  readonly pageId: EntityId;
  readonly state: () => DocumentState;
}

export function bench(prefix = 'm13'): Bench {
  const { editor, page } = emptyEditor(prefix);
  return { editor, pageId: page.id, state: () => editor.getState() };
}

/** IDs der Seitenobjekte, die `run` neu angelegt hat. */
export function created(b: Bench, run: () => void): EntityId[] {
  const before = b.state();
  run();
  return [...b.state().pageObjects.keys()].filter((id) => !before.pageObjects.has(id));
}

function onlyOfKind(b: Bench, ids: readonly EntityId[], kind: string): PageObject {
  const found = ids.map((id) => b.state().pageObjects.get(id)).find((o) => o?.kind === kind);
  if (found === undefined) throw new Error(`kein neues Objekt ${kind}`);
  return found;
}

export interface PlaceOptions extends Partial<PlacementWiringOptions> {
  readonly rotation?: SymbolPlacement['rotation'];
  readonly mirrored?: boolean;
  readonly productCode?: string;
  readonly deviceId?: EntityId;
}

export function placeCommand(
  b: Bench,
  key: string,
  x: number,
  y: number,
  options: PlaceOptions = {},
): Command {
  return placeSymbol(
    place(
      b.pageId,
      lib(key),
      options.deviceId === undefined
        ? { type: 'new', productCode: options.productCode }
        : { type: 'existing', deviceId: options.deviceId },
      {
        placement: {
          position: { x, y },
          rotation: options.rotation ?? 0,
          mirrored: options.mirrored ?? false,
        },
      },
    ),
  );
}

/** Platzieren ohne Verdrahten. */
export function put(
  b: Bench,
  key: string,
  x: number,
  y: number,
  options: PlaceOptions = {},
): SymbolInstanceObject {
  const ids = created(b, () => must(b.editor.execute(placeCommand(b, key, x, y, options))));
  return onlyOfKind(b, ids, 'symbol') as SymbolInstanceObject;
}

/** Der Befehl wie beim Klick in der Oberfläche: Platzieren und Verdrahten in einem Schritt. */
export function wired(first: Command, options: Partial<PlacementWiringOptions> = {}): Command {
  return sequenceCommands('commands.placeSymbol', first, (_state, changes) =>
    wirePlacedObjects({
      objectIds: changes.changes
        .filter(
          (c) =>
            c.kind === 'pageObject' &&
            c.before === null &&
            c.after !== null &&
            ['symbol', 'potentialConnector', 'continuation'].includes(c.after.kind),
        )
        .map((c) => c.id),
      insertIntoWires: options.insertIntoWires ?? true,
      autoConnect: options.autoConnect ?? true,
    }),
  );
}

export function click(
  b: Bench,
  key: string,
  x: number,
  y: number,
  options: PlaceOptions = {},
): SymbolInstanceObject {
  const ids = created(b, () =>
    must(b.editor.execute(wired(placeCommand(b, key, x, y, options), options))),
  );
  return onlyOfKind(b, ids, 'symbol') as SymbolInstanceObject;
}

export function potentialCommand(
  b: Bench,
  name: string,
  x: number,
  y: number,
  direction: WireDirection,
  type: PotentialType = 'other',
): Command {
  const known = [...b.state().potentials.values()].find((p) => p.name === name);
  return placePotentialConnector({
    pageId: b.pageId,
    position: { x, y },
    direction,
    potential:
      known === undefined
        ? {
            type: 'new',
            definition: {
              name,
              type,
              voltage: '',
              description: '',
              defaultColor: null,
              defaultCrossSection: null,
            },
          }
        : { type: 'existing', potentialId: known.id },
  });
}

export function connector(
  b: Bench,
  name: string,
  x: number,
  y: number,
  direction: WireDirection,
  options: Partial<PlacementWiringOptions> & { readonly auto?: boolean } = {},
): EntityId {
  const command = potentialCommand(b, name, x, y, direction);
  const ids = created(b, () =>
    must(b.editor.execute(options.auto === true ? wired(command, options) : command)),
  );
  return onlyOfKind(b, ids, 'potentialConnector').id;
}

export function continuation(
  b: Bench,
  name: string,
  x: number,
  y: number,
  direction: WireDirection,
  auto = false,
): EntityId {
  const command = placeContinuation({
    pageId: b.pageId,
    name,
    position: { x, y },
    direction,
  });
  const ids = created(b, () => must(b.editor.execute(auto ? wired(command) : command)));
  return onlyOfKind(b, ids, 'continuation').id;
}

export const atPin = (o: { readonly id: EntityId }, connectionId: string): WireEndTarget => ({
  type: 'connection',
  objectId: o.id,
  connectionId,
});
export const atConnector = (id: EntityId): WireEndTarget => ({ type: 'connector', objectId: id });
export const atFree = (x: number, y: number): WireEndTarget => ({
  type: 'free',
  point: { x, y },
});
export const onWire = (wireId: EntityId, x: number, y: number): WireEndTarget => ({
  type: 'onWire',
  wireId,
  point: { x, y },
});

export function draw(b: Bench, from: WireEndTarget, to: WireEndTarget): EntityId {
  const ids = created(b, () => must(b.editor.execute(drawWire({ pageId: b.pageId, from, to }))));
  const state = b.state();
  // Bei Abzweigen entstehen auch Teile der getroffenen Leitung: die zuletzt angelegte ist die gezeichnete.
  const wires = ids.filter((id) => state.pageObjects.get(id)?.kind === 'wire');
  return wires.at(-1) ?? '';
}

export function wires(state: DocumentState): WireObject[] {
  return [...state.pageObjects.values()].filter((o): o is WireObject => o.kind === 'wire');
}

/** Leitungen als sortierte Linienzüge (unabhängig von IDs und Laufrichtung). */
export function geometry(state: DocumentState): string[] {
  return wires(state)
    .map((w) => {
      const points = wirePoints(state, w).map((p) => `${String(p.x)},${String(p.y)}`);
      const forward = points.join(' ');
      const backward = [...points].reverse().join(' ');
      return forward < backward ? forward : backward;
    })
    .sort();
}

export function netlist(state: DocumentState): string {
  return serializeNetlist(
    buildNetlist({
      state,
      connectivity: computeConnectivity(state),
      formatDevice: createDeviceDesignationFormatter(
        state.structureNodes,
        state.settings.designationStyle,
      ),
    }),
  );
}

/** Befunde zweier Regeln zu doppelten Nummern und Adern (Code und Parameter). */
export function duplicateFindings(state: DocumentState): string[] {
  const report = runRuleCheck({
    state,
    connectivity: computeConnectivity(state),
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  });
  return report.messages
    .filter((m) => m.code === 'wireNumber.duplicate' || m.code === 'cable.coreUsedTwice')
    .map((m) => `${m.code} ${JSON.stringify(m.params)}`)
    .sort();
}

/** Netze mit mehr als einem Potenzial (direkt und weitergegeben), als Namen. */
export function mixedNets(state: DocumentState): string[] {
  return computeConnectivity(state)
    .nets.map((n) =>
      [...n.potentialIds, ...n.propagatedPotentialIds]
        .map((id) => state.potentials.get(id)?.name ?? '')
        .sort()
        .join('+'),
    )
    .filter((name) => name.includes('+'));
}

/** Klemmendarstellung mit Leistenzuordnung; `entryId` = weitere Darstellung derselben Klemme. */
export function terminalCommand(
  b: Bench,
  x: number,
  y: number,
  entryId?: EntityId,
  key = 'terminal',
): Command {
  const definition = lib(key);
  const known = b.state().findProjectSymbol(builtinLibrary.libraryId, definition.key)?.id;
  const id = known ?? '00000000-0000-4000-9000-000000000001';
  if (known === undefined) {
    must(
      b.editor.execute(
        upsertProjectSymbol({
          id,
          libraryId: builtinLibrary.libraryId,
          libraryVersion: builtinLibrary.version,
          connectionGrid: builtinLibrary.connectionGrid,
          definition,
        }),
      ),
    );
  }
  const strip = [...b.state().terminalStrips.values()][0];
  return placeStripSymbol({
    pageId: b.pageId,
    projectSymbolId: id,
    position: { x, y },
    rotation: 0,
    mirrored: false,
    strip:
      strip === undefined
        ? {
            type: 'new',
            kind: 'terminalStrip',
            device: { functionNodeId: null, locationNodeId: null },
          }
        : { type: 'existing', stripId: strip.id },
    ...(entryId === undefined ? {} : { entries: [{ type: 'existing' as const, entryId }] }),
  });
}

/** Führt den Befehl aus und liefert das neue Symbol. */
export function placed(b: Bench, command: Command): SymbolInstanceObject {
  const ids = created(b, () => must(b.editor.execute(command)));
  return onlyOfKind(b, ids, 'symbol') as SymbolInstanceObject;
}
