import {
  applyChangeSet,
  checkEditAllowed,
  composeChangeSets,
  ecadError,
  err,
  latestRevision,
  ok,
} from '@ecad/core';
import {
  ProjectSettingsId,
  type ChangeSet,
  type Command,
  type DocumentEditor,
  type DocumentState,
  type EcadResult,
  type Revision,
  type RevisionProjectTexts,
  type Transaction,
} from '@ecad/core/contracts';

/**
 * Bearbeitungsschutz nach Prüfung oder Freigabe (M10, ADR 0060). Entschieden wird allein von core
 * `checkEditAllowed`; diese Hülle um den Editor stellt ihn vor jeden Weg, der das Dokument ändert: Befehle,
 * Transaktionen, Undo und Redo. Eine abgelehnte Änderung wird gemerkt und kann nach dem Entsperren
 * nachgeholt werden.
 */
export interface BlockedEdit {
  /** Die geprüfte oder freigegebene Revision, die sperrt. */
  readonly revision: Revision;
  /** Führt die abgelehnte Änderung aus (nach „Neue Revision“ bzw. „Zurück in Bearbeitung“). */
  retry(): EcadResult<unknown>;
}

/**
 * Name und Beschreibung des Projekts liegen in Main und nicht im Undo-Verlauf. Damit Rückgängig und
 * Wiederholen keinen geprüften oder freigegebenen Stand mit anderen Angaben herstellen, merkt sich diese
 * Funktion je gesperrtem Stand die Angaben beim Verlassen: Bis dahin konnten sie sich nicht ändern, und jeder
 * Stand, zu dem man zurückkehren kann, wurde in dieser Sitzung verlassen.
 */
function projectTextsGuard(editor: DocumentEditor, texts: () => RevisionProjectTexts | null) {
  /** Je Fassung einer Revision: Undo und Redo setzen dasselbe Objekt wieder ein. */
  const seen = new WeakMap<Revision, RevisionProjectTexts>();
  const locked = (state: DocumentState): Revision | null => {
    const revision = latestRevision(state);
    return revision === null || revision.status === 'open' ? null : revision;
  };
  return {
    /** Vor jeder Änderung aufrufen. */
    remember(): void {
      const revision = locked(editor.getState());
      const current = texts();
      if (revision !== null && current !== null) {
        seen.set(revision, { name: current.name, description: current.description });
      }
    },
    check(next: ChangeSet): EcadResult<null> {
      if (!next.changes.some((c) => c.kind === 'revision')) return ok(null);
      const applied = applyChangeSet(editor.getState(), next);
      const revision = applied.ok ? locked(applied.value) : null;
      const then = revision === null ? undefined : seen.get(revision);
      const now = texts();
      if (revision === null || then === undefined || now === null) return ok(null);
      if (then.name === now.name && then.description === now.description) return ok(null);
      return err(
        ecadError(
          'INVALID_DOCUMENT_CHANGE',
          { reason: 'projectTextsChanged', label: revision.label, ...then },
          'project texts differ from the locked state',
        ),
      );
    },
  };
}

export function guardEditor(
  editor: DocumentEditor,
  onBlocked: (blocked: BlockedEdit) => void,
  projectTexts: () => RevisionProjectTexts | null = () => null,
): DocumentEditor {
  const locks = projectTextsGuard(editor, projectTexts);
  const block = (state: DocumentState, labelKey: string, changeSet: ChangeSet): void => {
    const revision = latestRevision(state);
    if (revision === null) return;
    onBlocked({
      revision,
      retry: () => guarded.execute({ labelKey, prepare: () => ok(changeSet) }),
    });
  };

  const execute = (command: Command): EcadResult<ChangeSet> => {
    locks.remember();
    let refused = null as { state: DocumentState; changeSet: ChangeSet } | null;
    const result = editor.execute({
      labelKey: command.labelKey,
      ...(command.mergeKey === undefined ? {} : { mergeKey: command.mergeKey }),
      prepare(context) {
        const prepared = command.prepare(context);
        if (!prepared.ok || prepared.value.changes.length === 0) return prepared;
        const allowed = checkEditAllowed(context.state, prepared.value);
        if (allowed.ok) return prepared;
        refused = { state: context.state, changeSet: prepared.value };
        return allowed;
      },
    });
    if (refused !== null) block(refused.state, command.labelKey, refused.changeSet);
    return result;
  };

  /** Undo und Redo: erst ansehen, was angewendet würde. */
  const step = (
    next: ChangeSet | null,
    labelKey: string | null,
    run: () => EcadResult<ChangeSet | null>,
  ): EcadResult<ChangeSet | null> => {
    if (next === null) return run();
    locks.remember();
    const state = editor.getState();
    const allowed = checkEditAllowed(state, next);
    if (allowed.ok) {
      // Kein Entsperren hilft hier: keine Rückfrage, nur die Meldung mit den damaligen Angaben.
      const texts = locks.check(next);
      return texts.ok ? run() : texts;
    }
    block(state, labelKey ?? 'commands.updateSettings', next);
    return allowed;
  };

  const guarded: DocumentEditor = {
    getState: () => editor.getState(),
    execute,
    beginTransaction(labelKey) {
      locks.remember();
      const before = editor.getState();
      const begun = editor.beginTransaction(labelKey);
      if (!begun.ok) return begun;
      const tx = begun.value;
      let composed: ChangeSet = { changes: [] };
      const wrapped: Transaction = {
        labelKey,
        get isOpen() {
          return tx.isOpen;
        },
        execute(command) {
          const result = tx.execute(command);
          if (result.ok) composed = composeChangeSets(composed, result.value);
          return result;
        },
        commit() {
          if (tx.isOpen && composed.changes.length > 0) {
            // Maßgeblich ist der Stand vor der Transaktion.
            const allowed = checkEditAllowed(before, composed);
            if (!allowed.ok) {
              tx.rollback();
              block(before, labelKey, composed);
              return allowed;
            }
          }
          return tx.commit();
        },
        rollback() {
          tx.rollback();
        },
      };
      return ok(wrapped);
    },
    undo: () => step(editor.peekUndo(), editor.undoLabelKey(), () => editor.undo()),
    redo: () => step(editor.peekRedo(), editor.redoLabelKey(), () => editor.redo()),
    canUndo: () => editor.canUndo(),
    canRedo: () => editor.canRedo(),
    peekUndo: () => editor.peekUndo(),
    peekRedo: () => editor.peekRedo(),
    undoLabelKey: () => editor.undoLabelKey(),
    redoLabelKey: () => editor.redoLabelKey(),
    reset: (state) => {
      editor.reset(state);
    },
    onStateChanged: (listener) => editor.onStateChanged(listener),
    onCommitted: (listener) => editor.onCommitted(listener),
  };
  return guarded;
}

/**
 * Für Änderungen, die nicht als ChangeSet durch den Editor laufen (Projektname und -beschreibung liegen in
 * Main): Sie sind geschützt wie die Projekteinstellungen.
 */
export function checkProjectInfoAllowed(state: DocumentState): EcadResult<null> {
  return checkEditAllowed(state, {
    changes: [
      { kind: 'settings', id: ProjectSettingsId, before: state.settings, after: state.settings },
    ],
  });
}
