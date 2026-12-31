/** M15: eine Vorlage allen Seiten zuweisen (ADR 0096). */
import { describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  assignTitleBlockTemplate,
  computeCrossReferences,
  computePagePaths,
  createCrossReferenceEngine,
  createDocumentEditor,
  createDocumentState,
  getAssignmentUsage,
  templateDraftOperations as ops,
  updatePage,
  updateSettings,
  type DocumentState,
} from '../../src/index';
import { defaultTitleBlockDefinition as base } from '../../src/model/defaultTitleBlock';
import {
  buildGoldenCrossReferenceDocument,
  createSequentialIdGenerator,
} from '../../src/test-support/index';
import { canonicalModel } from '../crossReference/xrefHelpers';
import { canon, def, must } from '../helpers';

const editorOf = (state: DocumentState) =>
  createDocumentEditor(state, { generateId: createSequentialIdGenerator('assign'), now: () => 0 });

const Id = '00000000-0000-4000-8000-0000000a5510';

/** Golden-Dokument der Querverweise plus Vorlage mit 10 Pfaden; die erste Seite nutzt sie schon. */
function prepared(width = base.titleBlock.width): DocumentState {
  const source = buildGoldenCrossReferenceDocument();
  const zones = def(base.frame.zones ?? undefined);
  const definition = ops.setSize(
    ops.setFrame(base, { zones: { ...zones, columnCount: 10 } }),
    width,
    base.titleBlock.height,
  );
  const state = must(
    createDocumentState({
      ...source,
      titleBlockTemplates: [
        ...must(createDocumentState(source)).titleBlockTemplates.values(),
        { id: Id, name: 'Zehn', builtinKey: null, definition },
      ],
    }),
  );
  const editor = editorOf(state);
  must(editor.execute(updatePage(def([...state.pages.keys()][0]), { templateId: Id })));
  must(
    editor.execute(
      updateSettings({
        reports: { ...state.settings.reports, templateId: BuiltinIds.defaultTitleBlockTemplate },
      }),
    ),
  );
  return editor.getState();
}

describe('assignTitleBlockTemplate', () => {
  it('wechselt nur unpassende Seiten, ein Undo, Engine = vollständige Berechnung', () => {
    const before = prepared();
    const first = def([...before.pages.keys()][0]);
    const usage = getAssignmentUsage(before, Id);
    expect(usage.pageIds).toHaveLength(before.pages.size - 1);
    expect(usage.pageIds).not.toContain(first);
    expect(usage.changedPathPageIds.length).toBeGreaterThan(0);

    const editor = editorOf(before);
    const engine = createCrossReferenceEngine(before);
    const changes = must(editor.execute(assignTitleBlockTemplate(Id, { asDefault: true })));
    expect(changes.changes.filter((c) => c.kind === 'page')).toHaveLength(usage.pageIds.length);
    const after = editor.getState();
    expect([...after.pages.values()].every((p) => p.templateId === Id)).toBe(true);
    expect(after.settings.defaultTemplateId).toBe(Id);
    expect(after.settings.reports.templateId).toBeNull();
    for (const id of usage.changedPathPageIds) {
      expect(computePagePaths(after, id).columns).toHaveLength(10);
    }
    engine.update(after, changes);
    const full = canonicalModel(computeCrossReferences(after), after);
    expect(canonicalModel(engine.get(), after)).toEqual(full);
    expect(full).not.toEqual(canonicalModel(computeCrossReferences(before), before));

    expect(must(editor.execute(assignTitleBlockTemplate(Id, { asDefault: true }))).changes).toEqual(
      [],
    );
    must(editor.undo());
    expect(canon(editor.getState())).toBe(canon(before));
  });

  it('Seiten ohne Rahmen bleiben ohne Rahmen', () => {
    const editor = editorOf(prepared());
    const bare = def([...editor.getState().pages.keys()][1]);
    must(editor.execute(updatePage(bare, { templateId: null })));
    expect(getAssignmentUsage(editor.getState(), Id).pageIds).not.toContain(bare);
    must(editor.execute(assignTitleBlockTemplate(Id, { asDefault: true })));
    expect(editor.getState().pages.get(bare)?.templateId).toBeNull();
    expect([...editor.getState().pages.values()].filter((p) => p.templateId !== Id)).toHaveLength(
      1,
    );
  });

  it('ohne Haken bleiben die Einstellungen', () => {
    const before = prepared();
    const editor = editorOf(before);
    must(editor.execute(assignTitleBlockTemplate(Id, { asDefault: false })));
    expect(editor.getState().settings).toBe(before.settings);
  });

  it('passt die Vorlage auf ein benutztes Blatt nicht, ändert sich nichts', () => {
    const editor = editorOf(prepared(25_000));
    const first = def([...editor.getState().pages.keys()][1]);
    must(editor.execute(updatePage(first, { format: 'A4', orientation: 'portrait' })));
    const before = editor.getState();
    const r = editor.execute(assignTitleBlockTemplate(Id, { asDefault: true }));
    expect(r.ok ? 'ok' : r.error.params).toMatchObject({
      reason: 'templateDoesNotFit',
      format: 'A4',
      orientation: 'portrait',
    });
    expect(editor.getState()).toBe(before);
  });
});
