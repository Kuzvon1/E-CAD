/**
 * M11-Gesamtabnahme: „Symbole aus Bibliothek aktualisieren“ in einem Projekt mit den Symbolen aus M10 (vor der
 * Kontaktkorrektur). Nur die Zeichnung ändert sich.
 */
import { describe, expect, it } from 'vitest';
import { builtinLibrary } from '../../../../symbols/src/index';
import {
  buildNetlist,
  computeConnections,
  computeConnectivity,
  computeCrossReferences,
  createDeviceDesignationFormatter,
  createDocumentState,
  createPage,
  drawWire,
  placeSymbol,
  resolveInstanceConnection,
  serializeNetlist,
  toDocumentSnapshot,
  updateProjectSymbolsFromLibrary,
  wirePoints,
  type DocumentState,
  type SymbolDefinition,
  type SymbolInstanceObject,
  type WireEnd,
} from '../../../src/index';
import { def, must } from '../../helpers';
import oldText from '../../fixtures/m11/m10-symbols.json?raw';
import { newEditor, run } from '../../macro/motorFeeder';

const old = JSON.parse(oldText) as { libraryVersion: string; symbols: SymbolDefinition[] };
const current = new Map(builtinLibrary.symbols.map((s) => [s.key, s]));

/** Ein Projekt mit jedem geänderten Symbol, alle an -K1 bzw. eigenen Geräten, Anschlüsse verdrahtet. */
function oldProject() {
  const editor = newEditor('update');
  const placed: SymbolInstanceObject[] = [];
  let pageId = '';
  let coilDevice = '';
  const coil = def(current.get('coil.contactor'));
  const place = (definition: SymbolDefinition, x: number, y: number, deviceId?: string) => {
    const [id] = run(
      editor,
      placeSymbol({
        pageId,
        source: {
          type: 'library',
          libraryId: builtinLibrary.libraryId,
          libraryVersion: old.libraryVersion,
          connectionGrid: builtinLibrary.connectionGrid,
          definition,
        },
        placement: { position: { x, y }, rotation: 0, mirrored: false },
        device: deviceId === undefined ? { type: 'new' } : { type: 'existing', deviceId },
      }),
    );
    return editor.getState().pageObjects.get(def(id)) as SymbolInstanceObject;
  };
  old.symbols.forEach((definition, i) => {
    if (i % 12 === 0) {
      must(editor.execute(createPage({ title: `S${String(i)}`, kind: 'schematic' })));
      pageId = def(
        [...editor.getState().pages.values()].find((p) => p.title === `S${String(i)}`),
      ).id;
      if (coilDevice === '') coilDevice = def(place(coil, 36_000, 4000).deviceId ?? undefined);
    }
    const x = 4000 + (i % 6) * 5200;
    const y = 6000 + Math.floor((i % 12) / 6) * 8000;
    const contact = definition.key.startsWith('contact');
    placed.push(place(definition, x, y, contact ? coilDevice : undefined));
  });
  // Jeder Anschluss bekommt eine Leitung: abwechselnd nach oben bzw. unten ins Freie.
  for (const instance of placed) {
    const symbol = editor.getState().projectSymbols.get(instance.symbolId);
    for (const [n, c] of def(symbol).definition.connections.entries()) {
      const at = def(resolveInstanceConnection(instance, symbol, c.id)).position;
      const from: WireEnd = { type: 'connection', objectId: instance.id, connectionId: c.id };
      const dy = at.y <= instance.position.y ? -800 - n * 100 : 800 + n * 100;
      run(
        editor,
        drawWire({
          pageId: instance.pageId,
          from,
          to: { type: 'free', point: { x: at.x, y: at.y + dy } },
        }),
      );
    }
  }
  return { editor, placed };
}

function view(state: DocumentState) {
  const connectivity = computeConnectivity(state);
  const refs = computeCrossReferences(state);
  const objects = [...state.pageObjects.values()];
  return {
    netlist: serializeNetlist(
      buildNetlist({
        state,
        connectivity,
        formatDevice: createDeviceDesignationFormatter(
          state.structureNodes,
          state.settings.designationStyle,
        ),
      }),
    ),
    nets: connectivity.nets,
    unconnected: connectivity.unconnectedPins,
    connections: computeConnections(state, connectivity).connections,
    crossReferences: objects.map((o) => [o.id, refs.getObjectReferences(o.id)]),
    objects,
    wires: objects.flatMap((o) => (o.kind === 'wire' ? [[o.id, wirePoints(state, o)]] : [])),
    pins: objects.flatMap((o) => {
      if (o.kind !== 'symbol') return [];
      const symbol = state.projectSymbols.get(o.symbolId);
      return def(symbol).definition.connections.map((c) => [
        o.id,
        c.id,
        c.defaultName,
        resolveInstanceConnection(o, symbol, c.id),
      ]);
    }),
  };
}

describe('M11 Gesamtabnahme: Symbole aus Bibliothek aktualisieren (Stand M10)', () => {
  const { editor } = oldProject();
  const before = editor.getState();
  const snapshot = toDocumentSnapshot(before, 'p', 0);
  const updates = [...before.projectSymbols.values()].flatMap((s) => {
    const definition = current.get(s.definition.key);
    return definition === undefined || JSON.stringify(definition) === JSON.stringify(s.definition)
      ? []
      : [{ projectSymbolId: s.id, libraryVersion: builtinLibrary.version, definition }];
  });

  it('die Fixture deckt die geänderten Symbole ab; das Projekt ist ladbar', () => {
    expect(old.symbols.length).toBeGreaterThanOrEqual(60);
    expect(updates.length).toBe(old.symbols.length);
    // Die Oberfläche bietet nur Symbole mit höherer Revision zum Aktualisieren an
    for (const s of old.symbols) {
      expect(current.get(s.key)?.revision, s.key).toBeGreaterThan(s.revision);
    }
    expect(createDocumentState(snapshot).ok).toBe(true);
  });

  it('Netzliste, Anschlüsse, Querverweise und Leitungsenden bleiben; neue Zeichnung; ein Undo', () => {
    const expected = view(before);
    must(editor.execute(updateProjectSymbolsFromLibrary(updates)));
    const after = editor.getState();
    expect(view(after)).toEqual(expected);
    for (const s of after.projectSymbols.values()) {
      expect(s.definition).toEqual(current.get(s.definition.key));
      const updated = updates.some((u) => u.projectSymbolId === s.id);
      expect(s.libraryVersion).toBe(updated ? builtinLibrary.version : old.libraryVersion);
    }
    expect(createDocumentState(toDocumentSnapshot(after, 'p', 0)).ok).toBe(true);
    must(editor.undo());
    expect(toDocumentSnapshot(editor.getState(), 'p', 0)).toEqual(snapshot);
  });
});
