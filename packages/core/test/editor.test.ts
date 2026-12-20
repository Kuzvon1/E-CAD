import { describe, expect, it } from 'vitest';
import type { ChangeSet, DocumentState } from '../src/index';
import {
  applyChangeSet,
  createDocumentEditor,
  createDocumentState,
  createLayer,
  createObjects,
  createPage,
  createStructureNode,
  createUndoStack,
  deleteLayer,
  deleteObjects,
  deletePage,
  duplicatePage,
  moveObjects,
  setProjectProperty,
  toDocumentSnapshot,
  updateLayer,
  updateObjects,
  updatePage,
  updateSettings,
} from '../src/index';
import {
  buildGoldenDocument,
  createRng,
  createSequentialIdGenerator,
  generatePerfObjects,
} from '../src/test-support/index';
import { bestMedianMs, canon, def, must, nowMs } from './helpers';

const line = (pageId: string, x: number): Parameters<typeof createObjects>[0][number] => ({
  kind: 'line',
  pageId,
  start: { x, y: 0 },
  end: { x: x + 100, y: 100 },
  stroke: { color: null, width: null, lineType: null },
});

function setup(options: { now?: () => number; undoLimit?: number } = {}) {
  const state = must(createDocumentState(buildGoldenDocument()));
  const gen = createSequentialIdGenerator('editor-test');
  const editor = createDocumentEditor(state, { generateId: gen, ...options });
  const pageId = def([...state.pages.values()].find((p) => p.kind === 'schematic')).id;
  return { editor, state, pageId, gen };
}

describe('UndoStack', () => {
  it('push leert Redo, Limit verwirft die ältesten', () => {
    const s = createUndoStack(3);
    const e = (n: number) => ({
      labelKey: `l${String(n)}`,
      changeSet: { changes: [] } as ChangeSet,
      mergeKey: null,
      timestamp: n,
    });
    for (let i = 0; i < 5; i++) s.push(e(i));
    expect(s.undoSize).toBe(3);
    expect(s.peekUndo()?.labelKey).toBe('l4');
    s.popUndo();
    expect(s.redoSize).toBe(1);
    s.push(e(9));
    expect(s.redoSize).toBe(0);
    s.popUndo();
    s.popUndo();
    s.popUndo();
    expect(s.popUndo()).toBeNull();
    expect(s.popRedo()?.labelKey).toBe('l2');
    s.clear();
    expect(s.undoSize + s.redoSize).toBe(0);
  });
});

describe('DocumentEditor', () => {
  it('execute, undo, redo; Ereignisse und Beschriftungen', () => {
    const { editor, pageId } = setup();
    const start = canon(editor.getState());
    const committed: string[] = [];
    const changed: string[] = [];
    editor.onCommitted((e) => committed.push(e.origin));
    editor.onStateChanged((e) => changed.push(e.origin));
    expect(editor.canUndo()).toBe(false);
    must(editor.execute(createObjects([line(pageId, 10)])));
    expect(editor.undoLabelKey()).toBe('commands.drawLine');
    const afterExec = canon(editor.getState());
    expect(afterExec).not.toBe(start);
    must(editor.undo());
    expect(canon(editor.getState())).toBe(start);
    expect(editor.redoLabelKey()).toBe('commands.drawLine');
    must(editor.redo());
    expect(canon(editor.getState())).toBe(afterExec);
    expect(committed).toEqual(['execute', 'undo', 'redo']);
    expect(changed).toEqual(['execute', 'undo', 'redo']);
    expect(must(editor.undo())).not.toBeNull();
    expect(must(editor.undo())).toBeNull();
  });

  it('Fehler ändern nichts und erzeugen keinen Eintrag; leere ChangeSets auch nicht', () => {
    const { editor, pageId } = setup();
    const before = editor.getState();
    const r = editor.execute(deleteObjects(['00000000-0000-4000-8000-00000000ffff']));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
    expect(editor.getState()).toBe(before);
    let events = 0;
    editor.onCommitted(() => events++);
    must(editor.execute(moveObjects([], 5, 5)));
    expect(events).toBe(0);
    expect(editor.canUndo()).toBe(false);
    expect(editor.getState()).toBe(before);
    expect(pageId).toBeTruthy();
  });

  it('neuer Befehl leert Redo', () => {
    const { editor, pageId } = setup();
    must(editor.execute(createObjects([line(pageId, 1)])));
    must(editor.undo());
    expect(editor.canRedo()).toBe(true);
    must(editor.execute(createObjects([line(pageId, 2)])));
    expect(editor.canRedo()).toBe(false);
  });

  it('Limit 500: ältester Eintrag fällt heraus', () => {
    const { editor } = setup({ undoLimit: 500 });
    for (let i = 0; i < 520; i++)
      must(editor.execute(setProjectProperty('customer', `v${String(i)}`)));
    let undone = 0;
    while (must(editor.undo()) !== null) undone++;
    expect(undone).toBe(500);
    expect(editor.getState().properties.get('customer')?.value).toBe('v19');
  });

  it('Zusammenfassen per mergeKey: 10 Moves in 1 s = 1 Undo-Schritt, danach neuer Schritt', () => {
    let t = 1_000;
    const { editor, pageId } = setup({ now: () => t });
    const created = must(editor.execute(createObjects([line(pageId, 500)])));
    const id = def(created.changes[0]).id;
    const start = canon(editor.getState());
    const committed: ChangeSet[] = [];
    editor.onCommitted((e) => committed.push(e.changeSet));
    for (let i = 0; i < 10; i++) {
      t += 50;
      must(editor.execute(moveObjects([id], 100, 0, 'move-arrow')));
    }
    // 10 Persistenz-Ereignisse, aber ein Undo-Schritt
    expect(committed.length).toBe(10);
    const moved = editor.getState().pageObjects.get(id);
    expect(moved?.kind === 'line' && moved.start.x).toBe(1500);
    t += 1_100;
    must(editor.execute(moveObjects([id], 100, 0, 'move-arrow')));
    must(editor.undo()); // nur der letzte, spätere Schritt
    const afterOne = editor.getState().pageObjects.get(id);
    expect(afterOne?.kind === 'line' && afterOne.start.x).toBe(1500);
    must(editor.undo()); // die 10 zusammengefassten
    expect(canon(editor.getState())).toBe(start);
    // Persistenz-Äquivalenz der Folge
    let replay = must(createDocumentState(buildGoldenDocument()));
    // Ausgangszustand vor Move: Objekt anlegen
    replay = must(applyChangeSet(replay, created));
    for (const cs of committed) replay = must(applyChangeSet(replay, cs));
    expect(replay.pageObjects.has(id)).toBe(true);
  });

  it('Zusammenfassen: Hin- und Zurückschieben hebt sich auf und hinterlässt keinen Eintrag', () => {
    const { editor, pageId } = setup({ now: () => 5 });
    const created = must(editor.execute(createObjects([line(pageId, 500)])));
    const id = def(created.changes[0]).id;
    must(editor.execute(moveObjects([id], 100, 0, 'k')));
    must(editor.execute(moveObjects([id], -100, 0, 'k')));
    expect(editor.undoLabelKey()).toBe('commands.drawLine');
    expect(editor.canRedo()).toBe(false);
  });

  it('kein Zusammenfassen nach Undo und bei anderem mergeKey', () => {
    const { editor, pageId } = setup({ now: () => 5 });
    const id = def(must(editor.execute(createObjects([line(pageId, 500)]))).changes[0]).id;
    must(editor.execute(moveObjects([id], 10, 0, 'a')));
    must(editor.execute(moveObjects([id], 10, 0, 'b')));
    must(editor.undo());
    must(editor.undo());
    expect((editor.getState().pageObjects.get(id) as { start: { x: number } }).start.x).toBe(500);
    must(editor.redo());
    must(editor.execute(moveObjects([id], 10, 0, 'a')));
    must(editor.undo());
    expect((editor.getState().pageObjects.get(id) as { start: { x: number } }).start.x).toBe(510);
  });

  describe('Transaktionen', () => {
    it('commit = 1 Undo-Eintrag und 1 onCommitted; Schritte sind sofort sichtbar', () => {
      const { editor, pageId } = setup();
      const start = canon(editor.getState());
      const committed: ChangeSet[] = [];
      const changedOrigins: string[] = [];
      editor.onCommitted((e) => committed.push(e.changeSet));
      editor.onStateChanged((e) => changedOrigins.push(e.origin));
      const tx = must(editor.beginTransaction('commands.test'));
      expect(editor.beginTransaction('x').ok).toBe(false);
      const n0 = editor.getState().pageObjects.size;
      must(tx.execute(createObjects([line(pageId, 1), line(pageId, 2)])));
      expect(editor.getState().pageObjects.size).toBe(n0 + 2);
      must(tx.execute(createPage({ title: 'T' })));
      expect(editor.execute(createObjects([line(pageId, 3)])).ok).toBe(false);
      expect(editor.undo().ok).toBe(false);
      expect(committed.length).toBe(0);
      must(tx.commit());
      expect(tx.isOpen).toBe(false);
      expect(committed.length).toBe(1);
      expect(changedOrigins).toEqual(['transaction', 'transaction']);
      expect(editor.undoLabelKey()).toBe('commands.test');
      must(editor.undo());
      expect(canon(editor.getState())).toBe(start);
      must(editor.redo());
      expect(editor.getState().pageObjects.size).toBe(n0 + 2);
      // persistierte Folge ergibt den Endstand
      let replay = must(createDocumentState(buildGoldenDocument()));
      replay = must(applyChangeSet(replay, def(committed[0])));
      expect(replay.pageObjects.size).toBe(n0 + 2);
    });

    it('rollback stellt den Ausgangszustand wieder her, ohne onCommitted und Undo-Eintrag', () => {
      const { editor, pageId } = setup();
      const start = canon(editor.getState());
      let committed = 0;
      editor.onCommitted(() => committed++);
      const tx = must(editor.beginTransaction('commands.test'));
      must(tx.execute(createObjects([line(pageId, 1)])));
      must(tx.execute(deletePage(pageId)));
      tx.rollback();
      expect(canon(editor.getState())).toBe(start);
      expect(committed).toBe(0);
      expect(editor.canUndo()).toBe(false);
      expect(tx.isOpen).toBe(false);
      // danach wieder normal bedienbar
      must(editor.execute(createObjects([line(pageId, 1)])));
    });

    it('fehlgeschlagener Schritt lässt die Transaktion offen und den Zustand unverändert', () => {
      const { editor } = setup();
      const tx = must(editor.beginTransaction('commands.test'));
      const before = editor.getState();
      expect(tx.execute(deletePage('00000000-0000-4000-8000-00000000ffff')).ok).toBe(false);
      expect(editor.getState()).toBe(before);
      expect(tx.isOpen).toBe(true);
      tx.rollback();
    });

    it('leere Transaktion erzeugt weder Eintrag noch Ereignis; reset bricht Transaktion ab', () => {
      const { editor, state } = setup();
      let committed = 0;
      editor.onCommitted(() => committed++);
      const tx = must(editor.beginTransaction('x'));
      must(tx.commit());
      expect(committed + editor.getState().revision).toBe(0);
      expect(editor.canUndo()).toBe(false);
      const tx2 = must(editor.beginTransaction('y'));
      editor.reset(state);
      expect(tx2.isOpen).toBe(false);
      expect(tx2.execute(setProjectProperty('customer', 'x')).ok).toBe(false);
    });
  });

  it('reset leert Stapel und meldet origin reset mit leerem delta', () => {
    const { editor, pageId, state } = setup();
    must(editor.execute(createObjects([line(pageId, 1)])));
    const events: { origin: string; n: number }[] = [];
    editor.onStateChanged((e) => events.push({ origin: e.origin, n: e.delta.changes.length }));
    editor.reset(state);
    expect(events).toEqual([{ origin: 'reset', n: 0 }]);
    expect(editor.canUndo()).toBe(false);
    expect(editor.getState()).toBe(state);
  });

  it('Unsubscribe beendet die Benachrichtigung', () => {
    const { editor } = setup();
    let n = 0;
    const off = editor.onCommitted(() => n++);
    must(editor.execute(setProjectProperty('customer', 'a')));
    off();
    must(editor.execute(setProjectProperty('customer', 'b')));
    expect(n).toBe(1);
  });

  it('Zufallsfolge: 500 Commands, alle Undo = Start, alle Redo = Ende, onCommitted-Replay = Ende', () => {
    const { editor, state: start } = setup({ now: () => 0 });
    const rng = createRng(20_261_218);
    const startSnapshot = JSON.stringify(toDocumentSnapshot(start, 's', 0));
    const committed: ChangeSet[] = [];
    editor.onCommitted((e) => committed.push(e.changeSet));

    const ids = (): string[] => [...editor.getState().pageObjects.keys()].sort();
    const pageIds = (): string[] => [...editor.getState().pages.keys()].sort();
    const layerIds = (): string[] => [...editor.getState().layers.keys()].sort();
    const nodeIds = (): string[] => [...editor.getState().structureNodes.keys()].sort();
    const pick = (a: string[]): string => rng.pick(a);
    const some = (a: string[], n: number): string[] =>
      Array.from({ length: Math.min(n, a.length) }, () => pick(a));

    let okCount = 0;
    let steps = 0;
    while (okCount < 500 && steps < 5_000) {
      steps++;
      const op = rng.int(0, 21);
      let cmd;
      switch (op) {
        case 0:
        case 1:
        case 2:
          cmd = createObjects(
            Array.from({ length: rng.int(1, 3) }, (_, i) =>
              line(pick(pageIds()), rng.int(0, 5000) + i),
            ),
          );
          break;
        case 3:
          cmd = updateObjects(some(ids(), 2).map((id) => ({ id, patch: { z: rng.int(1, 50) } })));
          break;
        case 4:
          cmd = deleteObjects(some(ids(), 3));
          break;
        case 5:
        case 6:
          cmd = moveObjects(
            some(ids(), 4),
            rng.int(-300, 300),
            rng.int(-300, 300),
            rng.bool() ? 'mv' : undefined,
          );
          break;
        case 7:
          cmd = createPage({
            title: `P${String(steps)}`,
          });
          break;
        case 8:
          cmd = updatePage(pick(pageIds()), {
            title: `U${String(steps)}`,
            gridSize: rng.pick([null, 100, 250]),
          });
          break;
        case 9:
          cmd = deletePage(pick(pageIds()));
          break;
        case 10:
          cmd = duplicatePage(pick(pageIds()));
          break;
        case 11:
          cmd = createLayer({ name: `L${String(steps)}`, color: '#112233' });
          break;
        case 12:
          cmd = updateLayer(pick(layerIds()), { visible: rng.bool(0.9), locked: rng.bool(0.1) });
          break;
        case 13:
          cmd = deleteLayer(pick(layerIds()));
          break;
        case 14:
          cmd = setProjectProperty(
            rng.pick(['customer', 'author', 'custom1']),
            `w${String(steps)}`,
          );
          break;
        case 15:
          cmd = updateSettings({ gridSize: rng.pick([100, 250, 400]) });
          break;
        case 16:
          cmd = createStructureNode({
            aspect: rng.pick(['function', 'location'] as const),
            parentId: rng.bool(0.5) && nodeIds().length > 0 ? pick(nodeIds()) : null,
            code: `X${String(steps)}`,
          });
          break;
        default:
          cmd = createObjects([line(pick(pageIds()), rng.int(0, 900))]);
      }
      if (editor.execute(cmd).ok) okCount++;
      // zwischendurch Undo/Redo mischen
      if (rng.bool(0.1) && editor.canUndo()) {
        must(editor.undo());
        if (rng.bool(0.5)) must(editor.redo());
      }
    }
    expect(okCount).toBe(500);
    // Redo-Stapel ggf. abarbeiten, damit der Endstand definiert ist
    while (editor.canRedo()) must(editor.redo());
    const endSnapshot = JSON.stringify(toDocumentSnapshot(editor.getState(), 's', 0));
    expect(endSnapshot).not.toBe(startSnapshot);

    // Persistenz-Äquivalenz: alle committed-ChangeSets nacheinander auf eine Kopie des Starts
    let replay: DocumentState = must(createDocumentState(buildGoldenDocument()));
    for (const cs of committed) replay = must(applyChangeSet(replay, cs));
    expect(JSON.stringify(toDocumentSnapshot(replay, 's', 0))).toBe(endSnapshot);

    // alle Undo → bytegleich zum Start
    let undone = 0;
    while (editor.canUndo()) {
      must(editor.undo());
      undone++;
    }
    expect(undone).toBeLessThanOrEqual(500);
    expect(JSON.stringify(toDocumentSnapshot(editor.getState(), 's', 0))).toBe(startSnapshot);
    // alle Redo → bytegleich zum Endstand
    while (editor.canRedo()) must(editor.redo());
    expect(JSON.stringify(toDocumentSnapshot(editor.getState(), 's', 0))).toBe(endSnapshot);
  });
});

describe('DocumentEditor: Leistung', () => {
  it('Verschieben, Undo und Redo auf einer Seite mit 10 000 Objekten', async ({ annotate }) => {
    const { editor, pageId } = setup({ undoLimit: 500 });
    const objs = generatePerfObjects(pageId, 10_000, 7).map((o) => ({
      ...o,
      id: undefined,
      z: undefined,
    }));
    const t0 = nowMs();
    must(editor.execute(createObjects(objs as never)));
    const createMs = nowMs() - t0;
    const id = def([...editor.getState().pageObjects.keys()][500]);
    // Verschieben immer in 3 Reihen (150 Undo-Schritte), damit Undo/Redo stets etwas zu tun haben
    const opts = { budget: 9.99, rounds: 3 };
    const exec = bestMedianMs(50, () => must(editor.execute(moveObjects([id], 10, 10))), {
      rounds: 3,
    });
    const undo = bestMedianMs(
      50,
      () => {
        if (!editor.canUndo()) throw new Error('kein Undo');
        must(editor.undo());
      },
      opts,
    );
    const redo = bestMedianMs(
      50,
      () => {
        if (!editor.canRedo()) throw new Error('kein Redo');
        must(editor.redo());
      },
      opts,
    );
    await annotate(
      `Editor (10000 Objekte): Anlegen aller ${createMs.toFixed(0)} ms; Median je 1 Objekt verschieben ${exec.toFixed(2)} ms, Undo ${undo.toFixed(2)} ms, Redo ${redo.toFixed(2)} ms`,
    );
    expect(exec).toBeLessThan(10);
    expect(undo).toBeLessThan(10);
    expect(redo).toBeLessThan(10);
  });
});
