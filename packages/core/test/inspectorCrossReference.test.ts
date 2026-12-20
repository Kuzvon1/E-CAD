import { describe, expect, it } from 'vitest';
import type { PropertyField, PropertySheet } from '../src/index';
import {
  BuiltinIds,
  buildDeviceTree,
  buildPropertySheet,
  createDocumentEditor,
  createDocumentState,
  createPropertyEditCommand,
  createStateDesignationFormatter,
  getDeviceRepresentations,
} from '../src/index';
import {
  buildGoldenCrossReferenceDocument,
  createSequentialIdGenerator,
} from '../src/test-support/index';
import { def, must } from './helpers';
import { deviceByCode, instanceByKey } from './crossReference/xrefHelpers';

function setup() {
  const state = must(createDocumentState(buildGoldenCrossReferenceDocument()));
  const editor = createDocumentEditor(state, {
    generateId: createSequentialIdGenerator('insp-xref'),
    now: () => 0,
  });
  return { editor };
}

function sheetOf(editor: ReturnType<typeof setup>['editor'], ids: string[]): PropertySheet {
  const state = editor.getState();
  return buildPropertySheet(
    state,
    { type: 'objects', ids },
    { formatDesignation: createStateDesignationFormatter(state) },
  );
}

function fieldOf(sheet: PropertySheet, key: string): PropertyField | undefined {
  return sheet.groups.flatMap((g) => g.fields).find((f) => f.key === key);
}

describe('Eigenschaftenfenster: Querverweise (M4 T3)', () => {
  it('Spule: nur lesendes Feld mit Kontaktspiegel, Schalter Querverweis/Kontaktspiegel', () => {
    const { editor } = setup();
    const coil = instanceByKey(editor.getState(), 'test.xref.coil', 3);
    const sheet = sheetOf(editor, [coil.id]);
    const group = def(sheet.groups.find((g) => g.id === 'crossReference'));
    expect(group.labelKey).toBe('inspector.group.crossReference');
    const targets = def(fieldOf(sheet, 'crossReference.targets'));
    expect(targets).toMatchObject({ type: 'multilineText', readOnly: true });
    expect((targets.value as string).split('\n')).toEqual([
      '1 2 /3.1',
      '3 4 /3.1',
      '5 6 /3.1',
      '13 14 /5.3',
      '31 34 =A2/1.2',
      '21 22 /7.1',
      '31 32 =A2/1.2',
    ]);
    expect(fieldOf(sheet, 'crossReference.showMirror')?.value).toBe(true);
    expect(fieldOf(sheet, 'crossReference.showText')?.value).toBe(true);
    // Querverweis-Platzhalter erscheint nicht zusätzlich als „Text sichtbar“
    expect(fieldOf(sheet, 'symbol.textVisible.crossReference')).toBeUndefined();
  });

  it('Kontakt und Unterbrechungsstelle zeigen ihre Ziele; Nebendarstellung ohne Spiegel-Schalter', () => {
    const { editor } = setup();
    const s = editor.getState();
    const no = instanceByKey(s, 'test.xref.contact.no', 5);
    const sheet = sheetOf(editor, [no.id]);
    expect(fieldOf(sheet, 'crossReference.targets')?.value).toBe('/3.2');
    expect(fieldOf(sheet, 'crossReference.showMirror')).toBeUndefined();
    const x2 = def(
      [...s.pageObjects.values()].find(
        (o) => o.kind === 'continuation' && o.name === 'X2' && s.pages.get(o.pageId)?.number === 5,
      ),
    );
    expect(fieldOf(sheetOf(editor, [x2.id]), 'crossReference.targets')?.value).toBe('/3.7\n/7.1');
  });

  it('Schalter setzen textPlacements.<key>.visible in einem Undo-Schritt, Offset bleibt', () => {
    const { editor } = setup();
    const coil = instanceByKey(editor.getState(), 'test.xref.coil', 3);
    must(
      editor.execute(
        must(
          createPropertyEditCommand({ type: 'objects', ids: [coil.id] }, [
            { key: 'crossReference.showMirror', value: false },
            { key: 'crossReference.showText', value: false },
          ]),
        ),
      ),
    );
    const after = instanceByKey(editor.getState(), 'test.xref.coil', 3);
    expect(after.textPlacements).toEqual({
      contactMirror: { offset: { x: 0, y: 400 }, visible: false },
      crossReference: { offset: { x: 0, y: 0 }, visible: false },
    });
    must(editor.undo());
    expect(instanceByKey(editor.getState(), 'test.xref.coil', 3).textPlacements).toEqual(
      coil.textPlacements,
    );
    // Schreibgeschütztes Feld lässt sich nicht ändern
    expect(
      createPropertyEditCommand({ type: 'objects', ids: [coil.id] }, [
        { key: 'crossReference.targets', value: 'x' },
      ]).ok,
    ).toBe(false);
  });

  it('Layer crossReferences wird in der Layer-Auswahl nicht angeboten', () => {
    const { editor } = setup();
    const coil = instanceByKey(editor.getState(), 'test.xref.coil', 3);
    const options = def(fieldOf(sheetOf(editor, [coil.id]), 'object.layerId')?.options);
    expect(options.some((o) => o.value === BuiltinIds.layers.crossReferences)).toBe(false);
    expect(options.some((o) => o.value === BuiltinIds.layers.symbols)).toBe(true);
  });
});

describe('Navigator: Seite.Pfad der Darstellungen (M4 T3)', () => {
  it('Darstellungen von -K1 mit Strompfad', () => {
    const { editor } = setup();
    const state = editor.getState();
    const labels = new Map([...state.pages.values()].map((p) => [p.id, `/${String(p.number)}`]));
    const reps = getDeviceRepresentations(state, deviceByCode(state, 'K1'), {
      language: 'de',
      formatPageLabel: (id) => labels.get(id) ?? '',
    });
    expect(reps.map((r) => r.pageLabel).sort()).toEqual(['/1.2', '/3.1', '/3.2', '/5.3', '/7.1']);
    const tree = buildDeviceTree(state, {
      grouping: 'flat',
      filter: 'K1',
      language: 'de',
      formatDesignation: createStateDesignationFormatter(state),
      formatPageLabel: (id) => labels.get(id) ?? '',
    });
    const k1 = def(tree[0]);
    expect(k1.type === 'device' && k1.representations.length).toBe(5);
  });
});
