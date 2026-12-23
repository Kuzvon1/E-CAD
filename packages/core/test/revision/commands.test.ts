import { describe, expect, it } from 'vitest';
import type {
  DocumentEditor,
  DocumentSnapshot,
  DocumentState,
  ReleasedBaseline,
  Revision,
} from '../../src/index';
import {
  checkEditAllowed,
  compareStates,
  createDocumentEditor,
  createDocumentState,
  latestReleasedRevision,
  latestRevision,
  revisionCommands,
  suggestRevisionLabel,
  updatePage,
} from '../../src/index';
import {
  buildGoldenDeviceDocument,
  createSequentialIdGenerator,
} from '../../src/test-support/index';
import { def, must } from '../helpers';
import { expectInvalid } from '../m2helpers';

const open = { label: 'A', description: 'Erstausgabe', createdBy: 'AB', createdOn: '2026-12-01' };
const release = {
  releasedBy: 'CV',
  releasedOn: '2026-12-03',
  pages: [],
  stateChecksum: 'a'.repeat(64),
};

function editorOf(snapshot: DocumentSnapshot = buildGoldenDeviceDocument()): DocumentEditor {
  return createDocumentEditor(must(createDocumentState(snapshot)), {
    generateId: createSequentialIdGenerator('rev-cmd'),
    now: () => 0,
  });
}

const texts = { name: 'Projekt', description: '' };
/** Stand der Freigabe, wie ihn die App aus dem Speicher lädt. */
const baseline = (state: DocumentState, after = texts): ReleasedBaseline => ({
  checksum: release.stateChecksum,
  state,
  project: { before: texts, after },
});

const last = (editor: DocumentEditor): Revision =>
  def(latestRevision(editor.getState()) ?? undefined);
const rename = (editor: DocumentEditor, title: string) =>
  updatePage(def([...editor.getState().pages.keys()].sort()[0]), { title });

/** Wie die App: erst `checkEditAllowed`, dann ausführen. */
function reasonOf(editor: DocumentEditor, changeSet: Parameters<typeof checkEditAllowed>[1]) {
  const result = checkEditAllowed(editor.getState(), changeSet);
  return result.ok ? null : result.error.params?.['reason'];
}

describe('Revisionsbefehle', () => {
  it('Beginnen, Prüfen, Zurücknehmen, Freigeben', () => {
    const editor = editorOf();
    must(editor.execute(revisionCommands.openRevision(open)));
    const id = last(editor).id;
    expect(last(editor)).toMatchObject({ status: 'open', sortIndex: 0, stateChecksum: null });
    must(editor.execute(revisionCommands.markChecked(id, 'BM', '2026-12-02')));
    expect(last(editor)).toMatchObject({ status: 'checked', checkedBy: 'BM' });
    must(editor.execute(revisionCommands.returnToOpen(id)));
    expect(last(editor)).toMatchObject({ status: 'open', checkedBy: '', checkedOn: '' });
    must(editor.execute(revisionCommands.updateRevision(id, { description: 'Neu' })));
    must(editor.execute(revisionCommands.releaseRevision(id, release)));
    expect(last(editor)).toMatchObject({ status: 'released', description: 'Neu' });
    expect(latestReleasedRevision(editor.getState())?.id).toBe(id);
    const released = editor.getState();
    must(editor.execute(revisionCommands.openRevision({ ...open, label: 'B' })));
    expect(last(editor)).toMatchObject({ label: 'B', sortIndex: 1 });
    expect(latestReleasedRevision(editor.getState())?.id).toBe(id);
    must(editor.execute(revisionCommands.deleteOpenRevision(last(editor).id, baseline(released))));
    expect(last(editor).id).toBe(id);
  });

  it('lehnt Schritte außerhalb des Ablaufs ab', () => {
    const editor = editorOf();
    expectInvalid(editor, revisionCommands.returnToOpen('nix'), 'unknownRevision');
    must(editor.execute(revisionCommands.openRevision(open)));
    const id = last(editor).id;
    expectInvalid(
      editor,
      revisionCommands.openRevision({ ...open, label: 'B' }),
      'revisionAlreadyOpen',
    );
    expectInvalid(editor, revisionCommands.returnToOpen(id), 'revisionNotChecked');
    expectInvalid(editor, revisionCommands.markChecked(id, 'BM', ''), 'invalidDate');
    expectInvalid(
      editor,
      revisionCommands.releaseRevision(id, { ...release, releasedOn: '' }),
      'invalidDate',
    );
    must(editor.execute(revisionCommands.markChecked(id, 'BM', '2026-12-02')));
    expectInvalid(editor, revisionCommands.markChecked(id, 'BM', '2026-12-02'), 'revisionNotOpen');
    must(editor.execute(revisionCommands.releaseRevision(id, release)));
    for (const command of [
      revisionCommands.updateRevision(id, { description: 'x' }),
      revisionCommands.markChecked(id, 'BM', '2026-12-04'),
      revisionCommands.returnToOpen(id),
      revisionCommands.releaseRevision(id, release),
      revisionCommands.deleteOpenRevision(id),
    ]) {
      expectInvalid(editor, command, 'revisionImmutable');
    }
    expectInvalid(editor, revisionCommands.openRevision(open), 'duplicateRevisionLabel');
  });

  it('Freigabe nur nach Prüfung, wenn verlangt', () => {
    const base = buildGoldenDeviceDocument();
    const editor = editorOf({
      ...base,
      settings: { ...base.settings, revisions: { labelScheme: 'letters', requireCheck: true } },
    });
    must(editor.execute(revisionCommands.openRevision(open)));
    const id = last(editor).id;
    expectInvalid(editor, revisionCommands.releaseRevision(id, release), 'revisionCheckRequired');
    must(editor.execute(revisionCommands.markChecked(id, 'BM', '2026-12-02')));
    must(editor.execute(revisionCommands.releaseRevision(id, release)));
  });

  it('Ablauf mit Undo und Redo über die Freigabe hinweg', () => {
    const editor = editorOf();
    const start = editor.getState();
    must(editor.execute(revisionCommands.openRevision(open)));
    must(editor.execute(rename(editor, 'Geändert')));
    const changed = editor.getState();
    must(editor.execute(revisionCommands.releaseRevision(last(editor).id, release)));
    expect(
      reasonOf(
        editor,
        must(
          rename(editor, 'x').prepare({
            state: editor.getState(),
            generateId: () => 'x',
          }),
        ),
      ),
    ).toBe('revisionReleased');

    // Die Freigabe selbst lässt sich zurücknehmen: Sie ändert nur `revision`.
    expect(reasonOf(editor, def(editor.peekUndo() ?? undefined))).toBeNull();
    must(editor.undo());
    expect(last(editor).status).toBe('open');
    expect(compareStates(changed, editor.getState()).changes).toEqual([]);
    expect(reasonOf(editor, def(editor.peekUndo() ?? undefined))).toBeNull();
    must(editor.undo());
    must(editor.undo());
    expect(compareStates(start, editor.getState()).changes).toEqual([]);
    expect(editor.peekUndo()).toBeNull();
    for (let i = 0; i < 3; i++) {
      expect(reasonOf(editor, def(editor.peekRedo() ?? undefined))).toBeNull();
      must(editor.redo());
    }
    expect(last(editor).status).toBe('released');
    expect(editor.peekRedo()).toBeNull();
  });

  it('peekUndo zeigt vor der Änderung, was die Sperre ablehnt', () => {
    // Der Editor selbst prüft nicht: eine Dokumentänderung liegt über der Freigabe auf dem Stapel.
    const editor = editorOf();
    must(editor.execute(revisionCommands.openRevision(open)));
    must(editor.execute(revisionCommands.releaseRevision(last(editor).id, release)));
    must(editor.execute(rename(editor, 'Trotzdem')));
    const state = editor.getState();
    expect(reasonOf(editor, def(editor.peekUndo() ?? undefined))).toBe('revisionReleased');
    expect(editor.getState()).toBe(state);
    must(editor.undo());
    expect(reasonOf(editor, def(editor.peekRedo() ?? undefined))).toBe('revisionReleased');
  });
});

describe('Offene Revision verwerfen (Review M10 W4)', () => {
  /** A freigegeben, B begonnen; `released` ist der Stand von A. */
  function started() {
    const editor = editorOf();
    must(editor.execute(revisionCommands.openRevision(open)));
    must(editor.execute(revisionCommands.releaseRevision(last(editor).id, release)));
    const released = editor.getState();
    must(editor.execute(revisionCommands.openRevision({ ...open, label: 'B' })));
    return { editor, released, id: last(editor).id };
  }

  it('lehnt ab, wenn das Projekt vom freigegebenen Stand abweicht', () => {
    const { editor, released, id } = started();
    must(editor.execute(rename(editor, 'Geändert')));
    expectInvalid(
      editor,
      revisionCommands.deleteOpenRevision(id, baseline(released)),
      'revisionHasChanges',
    );
    must(editor.undo());
    must(editor.execute(revisionCommands.deleteOpenRevision(id, baseline(released))));
    expect(last(editor).label).toBe('A');
  });

  it('zählt auch Name und Beschreibung', () => {
    const { editor, released, id } = started();
    expectInvalid(
      editor,
      revisionCommands.deleteOpenRevision(
        id,
        baseline(released, { name: 'Anders', description: '' }),
      ),
      'revisionHasChanges',
    );
  });

  it('lehnt ohne den richtigen Stand ab', () => {
    const { editor, released, id } = started();
    expectInvalid(editor, revisionCommands.deleteOpenRevision(id), 'revisionBaselineMissing');
    expectInvalid(
      editor,
      revisionCommands.deleteOpenRevision(id, {
        ...baseline(released),
        checksum: 'b'.repeat(64),
      }),
      'revisionBaselineMissing',
    );
  });

  it('ohne freigegebene Vorgängerin braucht es keinen Stand', () => {
    const editor = editorOf();
    must(editor.execute(revisionCommands.openRevision(open)));
    must(editor.execute(rename(editor, 'Geändert')));
    must(editor.execute(revisionCommands.deleteOpenRevision(last(editor).id)));
    expect(editor.getState().revisions.size).toBe(0);
  });
});

describe('Reihenfolge am Zahlenende (Review M10 N3)', () => {
  it('ein ausgereizter Zähler verhindert keine neue Revision', () => {
    const base = buildGoldenDeviceDocument();
    const released = (label: string, sortIndex: number, n: number): Revision => ({
      id: `00000000-0000-4000-8000-00000000000${String(n)}`,
      label,
      sortIndex,
      status: 'released',
      description: '',
      createdBy: '',
      createdOn: '',
      checkedBy: '',
      checkedOn: '',
      releasedBy: '',
      releasedOn: '',
      pages: [],
      stateChecksum: 'a'.repeat(64),
    });
    const editor = editorOf({
      ...base,
      revisions: [released('A', 5, 1), released('B', Number.MAX_SAFE_INTEGER, 2)],
    });
    must(editor.execute(revisionCommands.openRevision({ ...open, label: 'C' })));
    expect(last(editor)).toMatchObject({ label: 'C', sortIndex: 7, status: 'open' });
    expect(
      editor
        .getState()
        .getRevisionIds()
        .map((id) => editor.getState().revisions.get(id)?.label),
    ).toEqual(['A', 'B', 'C']);
    must(editor.undo());
    expect(last(editor).sortIndex).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('suggestRevisionLabel', () => {
  const suggest = (labels: readonly string[], scheme: 'letters' | 'numbers' = 'letters') => {
    const base = buildGoldenDeviceDocument();
    const revisions = labels.map((label, i): Revision => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      label,
      sortIndex: i,
      status: 'released',
      description: '',
      createdBy: '',
      createdOn: '',
      checkedBy: '',
      checkedOn: '',
      releasedBy: '',
      releasedOn: '',
      pages: [],
      stateChecksum: 'a'.repeat(64),
    }));
    return suggestRevisionLabel(
      must(
        createDocumentState({
          ...base,
          revisions,
          settings: { ...base.settings, revisions: { labelScheme: scheme, requireCheck: false } },
        }),
      ),
    );
  };

  it('Buchstaben ohne I und O, nach Z zweistellig', () => {
    expect(suggest([])).toBe('A');
    expect(suggest(['A'])).toBe('B');
    expect(suggest(['H'])).toBe('J');
    expect(suggest(['N'])).toBe('P');
    expect(suggest(['Z'])).toBe('AA');
    expect(suggest(['AZ'])).toBe('BA');
    expect(suggest(['ZZ'])).toBe('AAA');
  });

  it('Lücken werden nicht aufgefüllt, Fremdes zählt nicht', () => {
    expect(suggest(['A', 'C'])).toBe('D');
    expect(suggest(['C', 'A'])).toBe('D');
    expect(suggest(['A', 'X-1', 'IO', '7'])).toBe('B');
    expect(suggest(['b'])).toBe('C');
  });

  it('Zahlen, auch mit führender Null', () => {
    expect(suggest([], 'numbers')).toBe('1');
    expect(suggest(['1', '2'], 'numbers')).toBe('3');
    expect(suggest(['2', '9'], 'numbers')).toBe('10');
    expect(suggest(['01', '02'], 'numbers')).toBe('03');
    expect(suggest(['09'], 'numbers')).toBe('10');
    expect(suggest(['A', '4'], 'numbers')).toBe('5');
  });
});
