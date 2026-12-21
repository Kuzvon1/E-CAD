import { describe, expect, it } from 'vitest';
import type { Command, DocumentEditor, EntityId, LineObject, Page, PageObject } from '../src/index';
import {
  BuiltinIds,
  addTitleBlockTemplate,
  bringToFront,
  changeLayer,
  copyTitleBlockTemplate,
  createDocumentEditor,
  createDocumentState,
  createLayer,
  createObjects,
  createPage,
  createStructureNode,
  deleteLayer,
  deleteObjects,
  deletePage,
  deleteStructureNode,
  deleteTitleBlockTemplate,
  duplicatePage,
  moveObjects,
  moveStructureNode,
  removeProjectProperty,
  renameTitleBlockTemplate,
  sendToBack,
  setProjectProperty,
  updateLayer,
  updateObjects,
  updatePage,
  updateSettings,
  updateStructureNode,
} from '../src/index';
import {
  buildGoldenDocument,
  createSequentialIdGenerator,
  defaultLayerFor,
} from '../src/test-support/index';
import { canon, def, must } from './helpers';

function setup() {
  const state = must(createDocumentState(buildGoldenDocument()));
  const editor = createDocumentEditor(state, {
    generateId: createSequentialIdGenerator('cmd-test'),
    now: () => 0,
  });
  const pages = [...state.pages.values()];
  const schematic = def(pages.find((p) => p.kind === 'schematic'));
  const cover = def(pages.find((p) => p.kind === 'cover'));
  return { editor, schematic, cover };
}

/** execute → Zustand geprüft von `check`; undo → Ausgang; redo → Zustand nach execute. */
function roundtrip(editor: DocumentEditor, cmd: Command) {
  const before = canon(editor.getState());
  const cs = must(editor.execute(cmd));
  const after = canon(editor.getState());
  expect(after).not.toBe(before);
  must(editor.undo());
  expect(canon(editor.getState())).toBe(before);
  must(editor.redo());
  expect(canon(editor.getState())).toBe(after);
  return cs;
}

function expectInvalid(editor: DocumentEditor, cmd: Command, reason?: string): void {
  const before = editor.getState();
  const depth = editor.undoLabelKey();
  const r = editor.execute(cmd);
  expect(r.ok).toBe(false);
  if (!r.ok) {
    expect(r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
    if (reason !== undefined) expect(r.error.params?.['reason']).toBe(reason);
  }
  expect(editor.getState()).toBe(before);
  expect(editor.undoLabelKey()).toBe(depth);
}

const stroke = { color: null, width: null, lineType: null } as const;
const newLine = (pageId: EntityId, x = 0) =>
  ({ kind: 'line', pageId, start: { x, y: 0 }, end: { x: x + 1000, y: 500 }, stroke }) as const;

describe('Objekt-Commands', () => {
  it('createObjects: rundet, vergibt z oben, Standardlayer je Art', () => {
    const { editor, schematic } = setup();
    const cs = roundtrip(
      editor,
      createObjects([
        { ...newLine(schematic.id), start: { x: 10.4, y: 20.6 } },
        {
          kind: 'text',
          pageId: schematic.id,
          position: { x: 5, y: 5 },
          content: 'Hallo',
          height: 350,
          rotation: 0,
          hAlign: 'left',
          vAlign: 'baseline',
          font: 'standard',
          color: null,
        },
      ]),
    );
    expect(cs.changes.length).toBe(2);
    const l = def(cs.changes[0]?.after as PageObject | null);
    const t = def(cs.changes[1]?.after as PageObject | null);
    expect((l as LineObject).start).toEqual({ x: 10, y: 21 });
    expect(l.layerId).toBe(defaultLayerFor('line'));
    expect(t.layerId).toBe(BuiltinIds.layers.text);
    const maxZ = Math.max(
      ...[...editor.getState().pageObjects.values()]
        .filter((o) => o.layerId === l.layerId && o.id !== l.id && o.pageId === schematic.id)
        .map((o) => o.z),
    );
    expect(l.z).toBe(maxZ + 1);
  });

  it('createObjects: gesperrter Layer, unbekannte Seite/Layer, ungültige Werte', () => {
    const { editor, schematic } = setup();
    expectInvalid(
      editor,
      createObjects([newLine('00000000-0000-4000-8000-00000000aaaa')]),
      'unknownPage',
    );
    expectInvalid(
      editor,
      createObjects([{ ...newLine(schematic.id), layerId: 'nope' }]),
      'unknownLayer',
    );
    expectInvalid(editor, createObjects([{ ...newLine(schematic.id), end: { x: 1e12, y: 0 } }]));
    must(editor.execute(updateLayer(BuiltinIds.layers.graphics, { locked: true })));
    expectInvalid(editor, createObjects([newLine(schematic.id)]), 'layerLocked');
  });

  it('updateObjects: Teiländerung, rundet; Fehler bei gesperrtem Layer und unbekannten Feldern', () => {
    const { editor, schematic } = setup();
    const id = def(must(editor.execute(createObjects([newLine(schematic.id)]))).changes[0]).id;
    roundtrip(editor, updateObjects([{ id, patch: { end: { x: 99.7, y: 1 } } }]));
    expect((editor.getState().pageObjects.get(id) as LineObject).end).toEqual({ x: 100, y: 1 });
    expectInvalid(editor, updateObjects([{ id, patch: { radius: 5 } }]));
    expectInvalid(editor, updateObjects([{ id, patch: { start: { x: 0.5, y: NaN } } }]));
    expectInvalid(editor, updateObjects([{ id: 'x', patch: {} }]), 'unknownObject');
    must(editor.execute(updateLayer(BuiltinIds.layers.graphics, { locked: true })));
    expectInvalid(editor, updateObjects([{ id, patch: { z: 3 } }]), 'layerLocked');
  });

  it('deleteObjects, moveObjects (alle Arten), changeLayer', () => {
    const { editor, schematic } = setup();
    const state = editor.getState();
    const ids = state.getPageObjectIds(schematic.id).slice();
    expect(ids.length).toBeGreaterThan(20);
    roundtrip(editor, moveObjects(ids, 200.4, -100.6));
    for (const id of ids.slice(0, 3)) {
      const o = state.pageObjects.get(id);
      const m = editor.getState().pageObjects.get(id);
      expect(m).not.toEqual(o);
    }
    expect(must(editor.execute(moveObjects(ids, 0.2, 0))).changes).toEqual([]);

    const layer = must(editor.execute(createLayer({ name: 'Neu', color: '#00ff00' }))).changes[0];
    const target = def(layer).id;
    roundtrip(editor, changeLayer(ids.slice(0, 4), target));
    expect(editor.getState().pageObjects.get(def(ids[0]))?.layerId).toBe(target);
    must(editor.execute(updateLayer(target, { locked: true })));
    expectInvalid(editor, changeLayer(ids.slice(4, 6), target), 'layerLocked');
    expectInvalid(editor, deleteObjects([def(ids[0])]), 'layerLocked');
    expectInvalid(editor, moveObjects([def(ids[0])], 1, 1), 'layerLocked');

    roundtrip(editor, deleteObjects(ids.slice(10, 15)));
    expect(editor.getState().pageObjects.has(def(ids[10]))).toBe(false);
  });

  it('bringToFront / sendToBack ändern nur z innerhalb des Layers', () => {
    const { editor, schematic } = setup();
    const created = must(
      editor.execute(createObjects([newLine(schematic.id, 0), newLine(schematic.id, 5)])),
    );
    const [a, b] = created.changes.map((c) => c.id) as [string, string];
    const zOf = (id: string): number => def(editor.getState().pageObjects.get(id)).z;
    expect(zOf(b)).toBeGreaterThan(zOf(a));
    roundtrip(editor, bringToFront([a]));
    expect(zOf(a)).toBeGreaterThan(zOf(b));
    roundtrip(editor, sendToBack([a, b]));
    const layerZ = [...editor.getState().pageObjects.values()]
      .filter((o) => o.pageId === schematic.id && o.layerId === BuiltinIds.layers.graphics)
      .map((o) => o.z);
    expect(Math.min(...layerZ)).toBe(zOf(b));
    expect(zOf(b)).toBeLessThan(zOf(a)); // relative Reihenfolge bleibt erhalten
    // bereits ganz vorn → kein Eintrag
    must(editor.execute(bringToFront([b])));
    expect(must(editor.execute(bringToFront([b]))).changes).toEqual([]);
  });
});

describe('Seiten-Commands', () => {
  it('createPage: nächste freie Nummer je Struktur und Vorgaben aus den Einstellungen', () => {
    const { editor, schematic } = setup();
    const cs = roundtrip(editor, createPage({ title: 'Neu' }));
    const p = cs.changes[0]?.after as Page;
    expect(p.number).toBe(2); // (ohne Struktur): das Deckblatt hat Nr. 1
    expect(p.format).toBe('A3');
    expect(p.orientation).toBe('landscape');
    expect(p.templateId).toBe(BuiltinIds.defaultTitleBlockTemplate);
    const p2 = must(
      editor.execute(
        createPage({
          functionNodeId: schematic.functionNodeId,
          locationNodeId: schematic.locationNodeId,
        }),
      ),
    ).changes[0]?.after as Page;
    expect(p2.number).toBe(schematic.number + 1);
    must(
      editor.execute(
        updateSettings({ defaultPageFormat: 'A4', defaultPageOrientation: 'portrait' }),
      ),
    );
    const p3 = must(editor.execute(createPage({}))).changes[0]?.after as Page;
    expect([p3.format, p3.orientation]).toEqual(['A4', 'portrait']);
    expectInvalid(editor, createPage({ number: p3.number }), 'duplicatePageNumber');
    expectInvalid(editor, createPage({ functionNodeId: 'unbekannt' }));
  });

  it('updatePage: Felder, Strukturwechsel vergibt freie Nummer, doppelte Nummer → Fehler', () => {
    const { editor, schematic, cover } = setup();
    roundtrip(
      editor,
      updatePage(schematic.id, {
        title: 'Neu',
        format: 'A2',
        orientation: 'portrait',
        gridSize: 250,
        fieldValues: { drawnBy: 'LK' },
      }),
    );
    // Cover (ohne Struktur) in die Struktur der Schaltplanseite verschieben → Nummer kollidiert → automatisch frei
    roundtrip(
      editor,
      updatePage(cover.id, {
        functionNodeId: schematic.functionNodeId,
        locationNodeId: schematic.locationNodeId,
      }),
    );
    expect(editor.getState().pages.get(cover.id)?.number).toBe(schematic.number + 1);
    expectInvalid(
      editor,
      updatePage(cover.id, { number: schematic.number }),
      'duplicatePageNumber',
    );
    expectInvalid(editor, updatePage(cover.id, { format: 'B5' as never }));
    expectInvalid(editor, updatePage('x', {}), 'unknownPage');
  });

  it('deletePage löscht Objekte mit; duplicatePage vergibt neue IDs', () => {
    const { editor, schematic } = setup();
    const before = editor.getState();
    const n = before.getPageObjectIds(schematic.id).length;
    const cs = roundtrip(editor, duplicatePage(schematic.id));
    expect(cs.changes.length).toBe(n + 1);
    const copy = def(cs.changes.find((c) => c.kind === 'page')?.after as Page | null);
    expect(copy.id).not.toBe(schematic.id);
    expect(copy.number).toBe(schematic.number + 1);
    const ids = editor.getState().getPageObjectIds(copy.id);
    expect(ids.length).toBe(n);
    expect(ids.some((id) => before.pageObjects.has(id))).toBe(false);
    roundtrip(editor, deletePage(schematic.id));
    expect(editor.getState().getPageObjectIds(schematic.id).length).toBe(0);
    expect(editor.getState().pages.has(schematic.id)).toBe(false);
  });
});

describe('Struktur-Commands', () => {
  it('createStructureNode prüft den Code normativ', () => {
    const { editor } = setup();
    roundtrip(editor, createStructureNode({ aspect: 'function', code: 'B2', description: 'x' }));
    for (const code of ['a-1', 'a1', '1A', '', 'ÄB', 'ABCDEFGHIJKLMNOPQ']) {
      expectInvalid(
        editor,
        createStructureNode({ aspect: 'function', code }),
        'invalidStructureCode',
      );
    }
    expectInvalid(editor, createStructureNode({ aspect: 'function', code: 'B2' }), 'duplicateCode');
  });

  it('update, move (Zyklus, Aspekt, Tiefe), delete (Kinder, Seitenverweis)', () => {
    const { editor, schematic } = setup();
    const a = def(
      must(editor.execute(createStructureNode({ aspect: 'function', code: 'B1' }))).changes[0],
    ).id;
    const b = def(
      must(editor.execute(createStructureNode({ aspect: 'function', code: 'B2', parentId: a })))
        .changes[0],
    ).id;
    const c = def(
      must(editor.execute(createStructureNode({ aspect: 'function', code: 'B3', parentId: b })))
        .changes[0],
    ).id;
    roundtrip(editor, updateStructureNode(a, { code: 'B9', description: 'neu' }));
    expectInvalid(editor, updateStructureNode(a, { code: 'b9' }), 'invalidStructureCode');
    expectInvalid(editor, moveStructureNode(a, c), 'cycle');
    expectInvalid(editor, moveStructureNode(a, a), 'cycle');
    expectInvalid(editor, moveStructureNode(b, def(schematic.locationNodeId)), 'aspectMismatch');
    roundtrip(editor, moveStructureNode(c, null));
    expect(editor.getState().structureNodes.get(c)?.parentId).toBeNull();
    expectInvalid(editor, deleteStructureNode(a), 'hasChildren');
    expectInvalid(editor, deleteStructureNode(def(schematic.functionNodeId)), 'usedByPages');
    roundtrip(editor, deleteStructureNode(c));
    expectInvalid(editor, deleteStructureNode('x'), 'unknownStructureNode');
  });

  it('Tiefe maxDepth wird beim Verschieben beachtet', () => {
    const { editor } = setup();
    let parent: string | null = null;
    const chain: string[] = [];
    for (let i = 0; i < 8; i++) {
      const id: string = def(
        must(
          editor.execute(
            createStructureNode({ aspect: 'location', code: `D${String(i)}`, parentId: parent }),
          ),
        ).changes[0],
      ).id;
      chain.push(id);
      parent = id;
    }
    expectInvalid(
      editor,
      createStructureNode({ aspect: 'location', code: 'D9', parentId: parent }),
      'maxDepth',
    );
    const other = def(
      must(editor.execute(createStructureNode({ aspect: 'location', code: 'Z1' }))).changes[0],
    ).id;
    expectInvalid(editor, moveStructureNode(other, parent), 'maxDepth');
  });
});

describe('Layer-Commands', () => {
  it('create, update inkl. sichtbar/gesperrt/druckbar', () => {
    const { editor } = setup();
    const id = def(
      must(editor.execute(createLayer({ name: 'Meins', color: '#abcdef', lineWidth: 33.4 })))
        .changes[0],
    ).id;
    expect(editor.getState().layers.get(id)?.lineWidth).toBe(33);
    roundtrip(editor, updateLayer(id, { visible: false }));
    roundtrip(editor, updateLayer(id, { locked: true, printable: false, name: 'Anders' }));
    roundtrip(editor, updateLayer(BuiltinIds.layers.text, { color: '#ff0000' }));
    expectInvalid(editor, updateLayer(id, { color: 'rot' }));
    expectInvalid(editor, updateLayer('x', {}), 'unknownLayer');
  });

  it('deleteLayer: mitgelieferte nicht löschbar, Objekte wandern auf Grafik', () => {
    const { editor, schematic } = setup();
    expectInvalid(editor, deleteLayer(BuiltinIds.layers.frame), 'builtinDelete');
    const lid = def(
      must(editor.execute(createLayer({ name: 'Temp', color: '#123456' }))).changes[0],
    ).id;
    const objs = must(
      editor.execute(
        createObjects([
          { ...newLine(schematic.id, 1), layerId: lid },
          { ...newLine(schematic.id, 2), layerId: lid },
        ]),
      ),
    ).changes.map((c) => c.id);
    const cs = roundtrip(editor, deleteLayer(lid));
    expect(cs.changes.length).toBe(3);
    for (const id of objs) {
      expect(editor.getState().pageObjects.get(id)?.layerId).toBe(BuiltinIds.layers.graphics);
    }
    expect(editor.getState().layers.has(lid)).toBe(false);
  });
});

describe('Projekt- und Vorlagen-Commands', () => {
  it('Eigenschaften und Einstellungen', () => {
    const { editor } = setup();
    roundtrip(editor, setProjectProperty('customer', 'ACME'));
    roundtrip(editor, setProjectProperty('customer', 'ACME 2'));
    expect(must(editor.execute(setProjectProperty('customer', 'ACME 2'))).changes).toEqual([]);
    roundtrip(editor, removeProjectProperty('customer'));
    expectInvalid(editor, removeProjectProperty('customer'), 'unknownProperty');
    expectInvalid(editor, setProjectProperty('1ungültig', 'x'));
    roundtrip(editor, updateSettings({ gridSize: 250, designationStyle: 'dotSeparated' }));
    expectInvalid(editor, updateSettings({ gridSize: 3 }));
    expectInvalid(editor, updateSettings({ defaultTemplateId: 'x' }));
  });

  it('Vorlagen: kopieren, umbenennen, löschen (Seiten → Standardvorlage), Schutz der mitgelieferten', () => {
    const { editor, schematic } = setup();
    const def0 = def(
      editor.getState().titleBlockTemplates.get(BuiltinIds.defaultTitleBlockTemplate),
    );
    const copyId = def(
      must(editor.execute(copyTitleBlockTemplate(def0.id, 'Kopie'))).changes[0],
    ).id;
    const copy = def(editor.getState().titleBlockTemplates.get(copyId));
    expect([copy.name, copy.builtinKey]).toEqual(['Kopie', null]);
    roundtrip(editor, renameTitleBlockTemplate(copyId, 'Eigene'));
    expectInvalid(editor, renameTitleBlockTemplate(def0.id, 'X'), 'builtinModify');
    expectInvalid(editor, deleteTitleBlockTemplate(def0.id), 'builtinDelete');
    must(editor.execute(updatePage(schematic.id, { templateId: copyId })));
    must(editor.execute(updateSettings({ defaultTemplateId: copyId })));
    const cs = roundtrip(editor, deleteTitleBlockTemplate(copyId));
    expect(cs.changes.map((c) => c.kind).sort()).toEqual([
      'page',
      'settings',
      'titleBlockTemplate',
    ]);
    expect(editor.getState().pages.get(schematic.id)?.templateId).toBe(def0.id);
    expect(editor.getState().settings.defaultTemplateId).toBe(def0.id);
    const added = roundtrip(editor, addTitleBlockTemplate('Import', def0.definition));
    expect(added.changes.length).toBe(1);
    expectInvalid(
      editor,
      addTitleBlockTemplate('Kaputt', { ...def0.definition, formatVersion: 'x' as never }),
    );
    expectInvalid(editor, copyTitleBlockTemplate('x'), 'unknownTemplate');
  });

  it('Vorlage löschen, die als Berichtsvorlage gewählt ist: reports.templateId → null im selben ChangeSet (M5 Review B2)', () => {
    const { editor } = setup();
    const copyId = def(
      must(editor.execute(copyTitleBlockTemplate(BuiltinIds.defaultTitleBlockTemplate, 'Bericht')))
        .changes[0],
    ).id;
    const reports = editor.getState().settings.reports;
    must(editor.execute(updateSettings({ reports: { ...reports, templateId: copyId } })));
    const defaultBefore = editor.getState().settings.defaultTemplateId;
    // roundtrip prüft Undo (Zustand wie vorher) und Redo (Zustand wie nach dem Löschen).
    const cs = roundtrip(editor, deleteTitleBlockTemplate(copyId));
    expect(cs.changes.map((c) => c.kind)).toEqual(['settings', 'titleBlockTemplate']);
    const after = editor.getState();
    expect(after.titleBlockTemplates.has(copyId)).toBe(false);
    expect(after.settings.reports).toEqual({ ...reports, templateId: null });
    expect(after.settings.defaultTemplateId).toBe(defaultBefore);
    must(editor.undo());
    expect(editor.getState().settings.reports.templateId).toBe(copyId);
    expect(editor.getState().titleBlockTemplates.has(copyId)).toBe(true);
    must(editor.redo());
    expect(editor.getState().settings.reports.templateId).toBeNull();
  });

  it('Vorlage zugleich Standard- und Berichtsvorlage: beide Verweise in einer Einstellungsänderung', () => {
    const { editor } = setup();
    const def0 = BuiltinIds.defaultTitleBlockTemplate;
    const copyId = def(must(editor.execute(copyTitleBlockTemplate(def0, 'Beides'))).changes[0]).id;
    const reports = editor.getState().settings.reports;
    must(
      editor.execute(
        updateSettings({ defaultTemplateId: copyId, reports: { ...reports, templateId: copyId } }),
      ),
    );
    const cs = roundtrip(editor, deleteTitleBlockTemplate(copyId));
    expect(cs.changes.filter((c) => c.kind === 'settings')).toHaveLength(1);
    expect(editor.getState().settings.defaultTemplateId).toBe(def0);
    expect(editor.getState().settings.reports.templateId).toBeNull();
  });
});
