import { describe, expect, it } from 'vitest';
import type { Command, DocumentEditor, DocumentState, EntityId, PageKind } from '../../src/index';
import {
  compareStates,
  computeCabinetLayout,
  createDocumentEditor,
  createDocumentState,
  createPage,
  drawWire,
  isOutsideCircuit,
  moveObjects,
  placeSymbol,
  unplacedOutsideCircuit,
  updateDevice,
  updateSettings,
  updateWires,
  wireLabelsEnabled,
} from '../../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  testSymbols,
} from '../../src/test-support/index';
import { ids, stateWith } from '../cabinet/fixture';
import { def, must } from '../helpers';
import { librarySource, otherSymbols } from './helpers';

function editorOf(state: DocumentState): DocumentEditor {
  return createDocumentEditor(state, {
    generateId: createSequentialIdGenerator('m11-followup'),
    now: () => 0,
  });
}

const emptyEditor = (): DocumentEditor => editorOf(must(createDocumentState(buildEmptySnapshot())));

/** Führt den Befehl aus und liefert die Kennung des neu angelegten Eintrags einer Art. */
function add(editor: DocumentEditor, command: Command, kind: 'page' | 'pageObject'): EntityId {
  const changes = must(editor.execute(command)).changes;
  return def(changes.find((c) => c.kind === kind && c.before === null)).id;
}

const addPage = (editor: DocumentEditor, kind: PageKind): EntityId =>
  add(editor, createPage({ kind }), 'page');

const symbol = (
  editor: DocumentEditor,
  pageId: EntityId,
  definition: typeof testSymbols.coil,
  device: Parameters<typeof placeSymbol>[0]['device'],
): EntityId =>
  add(
    editor,
    placeSymbol({
      pageId,
      source: librarySource(definition),
      placement: { position: { x: 4000, y: 4000 }, rotation: 0, mirrored: false },
      device,
    }),
    'pageObject',
  );

const deviceOf = (state: DocumentState, objectId: EntityId): EntityId => {
  const o = state.pageObjects.get(objectId);
  return def(o?.kind === 'symbol' ? o.deviceId : null);
};

const aspects = (before: DocumentState, after: DocumentState): string[] => [
  ...new Set(compareStates(before, after).changes.flatMap((c) => [...c.aspects])),
];

describe('Revisionsvergleich: Symbole ohne elektrische Bedeutung', () => {
  it('Verschieben eines reinen Fluidsymbols ist nicht „elektrisch“, Änderungen am Gerät selbst wie bisher', () => {
    const editor = emptyEditor();
    const page = addPage(editor, 'fluid');
    const valve = symbol(editor, page, otherSymbols.fluid, { type: 'new' });
    const device = deviceOf(editor.getState(), valve);

    let before = editor.getState();
    must(editor.execute(moveObjects([valve], 400, 0)));
    expect(aspects(before, editor.getState())).toEqual(['layout']);

    // Weitere Darstellung eines vorhandenen Geräts: nur die Darstellung ändert sich.
    before = editor.getState();
    symbol(editor, page, otherSymbols.fluid, { type: 'existing', deviceId: device });
    expect(aspects(before, editor.getState())).not.toContain('electrical');
    expect(aspects(editor.getState(), before)).not.toContain('electrical');

    before = editor.getState();
    must(editor.execute(updateDevice(device, { productCode: 'QM77' })));
    // Unverändert gegenüber elektrischen Geräten: Das Kennzeichen zählt als „text“.
    expect(aspects(before, editor.getState())).toEqual(['text']);
  });

  it('mit Spule im Stromlaufplan bleibt das Ventilsymbol „elektrisch“', () => {
    const editor = emptyEditor();
    const schematic = addPage(editor, 'schematic');
    const fluid = addPage(editor, 'fluid');
    const coil = symbol(editor, schematic, testSymbols.coil, { type: 'new' });
    const before = editor.getState();
    symbol(editor, fluid, otherSymbols.fluid, {
      type: 'existing',
      deviceId: deviceOf(before, coil),
    });
    expect(aspects(before, editor.getState())).toContain('electrical');
  });
});

describe('Linienbeschriftungen nicht elektrischer Seiten', () => {
  it('„Leitungsnummern anzeigen“ wirkt nur auf elektrische Seiten, auch im Revisionsvergleich', () => {
    const editor = emptyEditor();
    const pages = (['schematic', 'singleLine', 'fluid', 'process'] as const).map((kind) =>
      addPage(editor, kind),
    );
    for (const pageId of pages) {
      const wire = add(
        editor,
        drawWire({
          pageId,
          from: { type: 'free', point: { x: 2000, y: 2000 } },
          to: { type: 'free', point: { x: 8000, y: 2000 } },
        }),
        'pageObject',
      );
      must(editor.execute(updateWires([wire], { attributes: { number: 'P1' } })));
    }
    const shown = editor.getState();
    must(
      editor.execute(
        updateSettings({ wires: { ...shown.settings.wires, showWireNumbers: false } }),
      ),
    );
    const hidden = editor.getState();
    expect(pages.map((p) => wireLabelsEnabled(hidden, p))).toEqual([false, true, true, true]);
    expect(compareStates(shown, hidden).pages.map((p) => p.pageId)).toEqual([pages[0]]);
  });
});

describe('Schrankaufbau: reine Fluidteile fehlen nicht', () => {
  it('erst mit Spule im Stromlaufplan gilt das Ventil als nicht platziert', () => {
    const editor = editorOf(stateWith());
    const cabinet = def(editor.getState().cabinets.get(ids.cabinet));
    const fluid = addPage(editor, 'fluid');
    const valve = symbol(editor, fluid, otherSymbols.fluid, {
      type: 'new',
      productCode: 'QM99',
      functionNodeId: null,
      locationNodeId: cabinet.locationNodeId,
    });
    const device = deviceOf(editor.getState(), valve);
    const view = (state: DocumentState) => {
      const layout = computeCabinetLayout(state);
      return {
        unplaced: layout.unplaced.get(cabinet.id)?.includes(device),
        finding: layout.issues.some((i) => i.code === 'notPlaced' && i.deviceIds.includes(device)),
        outside: unplacedOutsideCircuit(state).get(cabinet.id)?.includes(device),
      };
    };
    expect(isOutsideCircuit(editor.getState(), device)).toBe(true);
    expect(view(editor.getState())).toEqual({ unplaced: false, finding: false, outside: true });

    const schematic = addPage(editor, 'schematic');
    symbol(editor, schematic, testSymbols.coil, { type: 'existing', deviceId: device });
    expect(view(editor.getState())).toEqual({ unplaced: true, finding: true, outside: false });
  });
});
