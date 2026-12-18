import type { UndoEntry, UndoStack } from '../contracts/commands';
import { UndoDefaults } from '../contracts/commands';

/** Undo-/Redo-Stapel (Contract `UndoStack`). Neuer Eintrag leert Redo; über `limit` fallen die ältesten heraus. */
/** Stapel mit zus�tzlichem `discardTop` (verwirft den obersten Undo-Eintrag ohne Redo-Eintrag). */
export interface DiscardableUndoStack extends UndoStack {
  discardTop(): void;
}

export function createUndoStack(limit: number = UndoDefaults.limit): DiscardableUndoStack {
  const max = Math.max(1, Math.floor(limit));
  const undo: UndoEntry[] = [];
  const redo: UndoEntry[] = [];
  const trim = (): void => {
    if (undo.length > max) undo.splice(0, undo.length - max);
  };
  return {
    limit: max,
    push(entry) {
      undo.push(entry);
      redo.length = 0;
      trim();
    },
    replaceTop(entry) {
      if (undo.length === 0) undo.push(entry);
      else undo[undo.length - 1] = entry;
    },
    peekUndo: () => undo[undo.length - 1] ?? null,
    peekRedo: () => redo[redo.length - 1] ?? null,
    popUndo() {
      const e = undo.pop();
      if (e === undefined) return null;
      redo.push(e);
      return e;
    },
    popRedo() {
      const e = redo.pop();
      if (e === undefined) return null;
      undo.push(e);
      trim();
      return e;
    },
    discardTop() {
      undo.pop();
    },
    clear() {
      undo.length = 0;
      redo.length = 0;
    },
    get undoSize() {
      return undo.length;
    },
    get redoSize() {
      return redo.length;
    },
  };
}
