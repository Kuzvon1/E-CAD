import type { ChangeSet } from '../contracts/changes';
import type {
  ChangeOrigin,
  Command,
  CommittedEvent,
  DocumentEditor,
  DocumentEditorFactory,
  DocumentEditorOptions,
  DocumentState,
  StateChangedEvent,
  Transaction,
} from '../contracts/commands';
import { UndoDefaults } from '../contracts/commands';
import type { EcadResult } from '../contracts/errors';
import type { Unsubscribe } from '../contracts/ipc';
import {
  applyChangeSet,
  composeChangeSets,
  invertChangeSet,
  materializeState,
} from '../model/changes';
import { invalidChange } from '../model/validate';
import { err, ok } from '../result';
import { createUndoStack } from './undoStack';

const EMPTY: ChangeSet = Object.freeze({ changes: Object.freeze([]) });

/**
 * Editor über einem unveränderlichen DocumentState (docs/adr/0009). Undo = Inverse des gespeicherten
 * ChangeSets anwenden, Redo = Original erneut anwenden. Fehler ändern nie Zustand oder Stapel.
 */
export const createDocumentEditor: DocumentEditorFactory = (
  initial: DocumentState,
  options: DocumentEditorOptions,
): DocumentEditor => {
  const now = options.now ?? ((): number => Date.now());
  const mergeWindow = options.mergeWindowMs ?? UndoDefaults.mergeWindowMs;
  const stack = createUndoStack(options.undoLimit ?? UndoDefaults.limit);
  const changedListeners = new Set<(e: StateChangedEvent) => void>();
  const committedListeners = new Set<(e: CommittedEvent) => void>();

  let state = initial;
  /** Verhindert Zusammenfassen direkt nach Undo/Redo/Transaktion/Reset. */
  let mergeBarrier = true;
  let activeTx: TransactionImpl | null = null;

  const emitChanged = (delta: ChangeSet, origin: ChangeOrigin): void => {
    const event: StateChangedEvent = { state, delta, origin };
    for (const l of [...changedListeners]) l(event);
  };
  const emitCommitted = (changeSet: ChangeSet, origin: CommittedEvent['origin']): void => {
    const event: CommittedEvent = { changeSet, origin };
    for (const l of [...committedListeners]) l(event);
  };

  const txOpenError = <T>(): EcadResult<T> => err(invalidChange('transactionOpen', undefined));

  function runCommand(
    command: Command,
    base: DocumentState,
    patch = false,
  ): EcadResult<{ cs: ChangeSet; next: DocumentState }> {
    const prepared = command.prepare({ state: base, generateId: options.generateId });
    if (!prepared.ok) return prepared;
    const cs = prepared.value;
    if (cs.changes.length === 0) return ok({ cs, next: base });
    const applied = applyChangeSet(base, cs, { patch });
    if (!applied.ok) return applied;
    return ok({ cs, next: applied.value });
  }

  class TransactionImpl implements Transaction {
    open = true;
    composed: ChangeSet = EMPTY;
    constructor(readonly labelKey: string) {}
    get isOpen(): boolean {
      return this.open;
    }
    execute(command: Command): EcadResult<ChangeSet> {
      if (!this.open) return err(invalidChange('transactionClosed', undefined));
      const r = runCommand(command, state, true);
      if (!r.ok) return r;
      if (r.value.cs.changes.length === 0) return ok(r.value.cs);
      state = r.value.next;
      this.composed = composeChangeSets(this.composed, r.value.cs);
      emitChanged(r.value.cs, 'transaction');
      return ok(r.value.cs);
    }
    commit(): EcadResult<ChangeSet> {
      if (!this.open) return err(invalidChange('transactionClosed', undefined));
      this.open = false;
      activeTx = null;
      mergeBarrier = true;
      state = materializeState(state);
      const cs = this.composed;
      if (cs.changes.length === 0) return ok(cs);
      stack.push({ labelKey: this.labelKey, changeSet: cs, mergeKey: null, timestamp: now() });
      emitCommitted(cs, 'transaction');
      return ok(cs);
    }
    rollback(): void {
      if (!this.open) return;
      this.open = false;
      activeTx = null;
      if (this.composed.changes.length === 0) return;
      const inv = invertChangeSet(this.composed);
      const applied = applyChangeSet(state, inv);
      if (!applied.ok) throw new Error('rollback failed: state changed outside the transaction');
      state = applied.value;
      emitChanged(inv, 'rollback');
    }
  }

  const editor: DocumentEditor = {
    getState: () => state,
    execute(command) {
      if (activeTx !== null) return txOpenError();
      const r = runCommand(command, state);
      if (!r.ok) return r;
      const { cs, next } = r.value;
      if (cs.changes.length === 0) return ok(cs);
      const t = now();
      const top = stack.peekUndo();
      const key = command.mergeKey ?? null;
      state = next;
      if (
        key !== null &&
        !mergeBarrier &&
        top?.mergeKey === key &&
        stack.redoSize === 0 &&
        t - top.timestamp <= mergeWindow
      ) {
        const merged = composeChangeSets(top.changeSet, cs);
        if (merged.changes.length === 0) stack.discardTop();
        else stack.replaceTop({ ...top, changeSet: merged, timestamp: t });
      } else {
        stack.push({ labelKey: command.labelKey, changeSet: cs, mergeKey: key, timestamp: t });
      }
      mergeBarrier = false;
      emitChanged(cs, 'execute');
      emitCommitted(cs, 'execute');
      return ok(cs);
    },
    beginTransaction(labelKey) {
      if (activeTx !== null) return txOpenError();
      activeTx = new TransactionImpl(labelKey);
      return ok(activeTx);
    },
    undo() {
      if (activeTx !== null) return txOpenError();
      const entry = stack.peekUndo();
      if (entry === null) return ok(null);
      const inv = invertChangeSet(entry.changeSet);
      const applied = applyChangeSet(state, inv);
      if (!applied.ok) return applied;
      stack.popUndo();
      state = applied.value;
      mergeBarrier = true;
      emitChanged(inv, 'undo');
      emitCommitted(inv, 'undo');
      return ok(inv);
    },
    redo() {
      if (activeTx !== null) return txOpenError();
      const entry = stack.peekRedo();
      if (entry === null) return ok(null);
      const applied = applyChangeSet(state, entry.changeSet);
      if (!applied.ok) return applied;
      stack.popRedo();
      state = applied.value;
      mergeBarrier = true;
      emitChanged(entry.changeSet, 'redo');
      emitCommitted(entry.changeSet, 'redo');
      return ok(entry.changeSet);
    },
    canUndo: () => activeTx === null && stack.undoSize > 0,
    canRedo: () => activeTx === null && stack.redoSize > 0,
    peekUndo() {
      const entry = activeTx === null ? stack.peekUndo() : null;
      return entry === null ? null : invertChangeSet(entry.changeSet);
    },
    peekRedo: () => (activeTx === null ? (stack.peekRedo()?.changeSet ?? null) : null),
    undoLabelKey: () => stack.peekUndo()?.labelKey ?? null,
    redoLabelKey: () => stack.peekRedo()?.labelKey ?? null,
    reset(next) {
      if (activeTx !== null) {
        activeTx.open = false;
        activeTx = null;
      }
      state = next;
      stack.clear();
      mergeBarrier = true;
      emitChanged(EMPTY, 'reset');
    },
    onStateChanged(listener): Unsubscribe {
      changedListeners.add(listener);
      return () => {
        changedListeners.delete(listener);
      };
    },
    onCommitted(listener): Unsubscribe {
      committedListeners.add(listener);
      return () => {
        committedListeners.delete(listener);
      };
    },
  };
  return editor;
};
