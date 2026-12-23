/**
 * Befehle für den Revisionsablauf (Contract `RevisionCommandFactories`). Eindeutigkeit von Index und Reihenfolge
 * sowie die Form der Felder prüft das Modell beim Anwenden; hier steht der Ablauf.
 */
import type { ChangeSet, EntityChangeOf } from '../contracts/changes';
import type { Command, CommandContext, DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import {
  RevisionLimits,
  type Revision,
  type RevisionCommandFactories,
} from '../contracts/revision';
import { failResult } from '../commands/helpers';
import { canonicalEquals } from '../model/canonical';
import { ok } from '../result';
import { compareStates } from './compare';

/** Die letzte Revision (höchster `sortIndex`) oder `null`. Nur sie kann noch offen oder geprüft sein. */
export function latestRevision(state: DocumentState): Revision | null {
  const id = state.getRevisionIds().at(-1);
  return (id === undefined ? undefined : state.revisions.get(id)) ?? null;
}

/** Die jüngste freigegebene Revision oder `null`; ihr Stand ist der Vergleichsstand der nächsten Freigabe. */
export function latestReleasedRevision(state: DocumentState): Revision | null {
  const ids = state.getRevisionIds();
  for (let i = ids.length - 1; i >= 0; i--) {
    const revision = state.revisions.get(ids[i] ?? '');
    if (revision?.status === 'released') return revision;
  }
  return null;
}

/** Zählt nur die Revisionen am Zahlenende neu, direkt nach den übrigen; die Reihenfolge bleibt. */
function renumberFromEnd(state: DocumentState): EntityChangeOf<'revision'>[] {
  const limit = Number.MAX_SAFE_INTEGER - RevisionLimits.maxRevisions;
  const changes: EntityChangeOf<'revision'>[] = [];
  let next = 0;
  for (const id of state.getRevisionIds()) {
    const before = state.revisions.get(id);
    if (before === undefined) continue;
    if (before.sortIndex <= limit) next = before.sortIndex + 1;
    else {
      changes.push({ kind: 'revision', id, before, after: { ...before, sortIndex: next++ } });
    }
  }
  return changes;
}

function write(before: Revision | null, after: Revision | null): EcadResult<ChangeSet> {
  if (canonicalEquals(before, after)) return ok({ changes: [] });
  const id = (after ?? before)?.id ?? '';
  return ok({ changes: [{ kind: 'revision', id, before, after }] });
}

/** Befehl auf einer vorhandenen, noch nicht freigegebenen Revision. */
function onUnreleased(
  labelKey: string,
  id: EntityId,
  run: (revision: Revision, context: CommandContext) => EcadResult<ChangeSet>,
): Command {
  return {
    labelKey,
    prepare(context) {
      const revision = context.state.revisions.get(id);
      if (revision === undefined) return failResult('unknownRevision', { id });
      if (revision.status === 'released') return failResult('revisionImmutable', { id });
      return run(revision, context);
    },
  };
}

export const revisionCommands: RevisionCommandFactories = {
  openRevision(input) {
    return {
      labelKey: 'commands.openRevision',
      prepare({ state, generateId }) {
        const last = latestRevision(state);
        if (last !== null && last.status !== 'released') return failResult('revisionAlreadyOpen');
        // Eine Datei mit ausgereiztem Zähler darf keine neue Revision verhindern: dann neu durchzählen.
        const renumbered = Number.isSafeInteger((last?.sortIndex ?? 0) + 1)
          ? []
          : renumberFromEnd(state);
        const highest = renumbered.at(-1)?.after?.sortIndex ?? last?.sortIndex ?? -1;
        const added = write(null, {
          id: generateId(),
          label: input.label,
          sortIndex: highest + 1,
          status: 'open',
          description: input.description,
          createdBy: input.createdBy,
          createdOn: input.createdOn,
          checkedBy: '',
          checkedOn: '',
          releasedBy: '',
          releasedOn: '',
          pages: [],
          stateChecksum: null,
        });
        return added.ok ? ok({ changes: [...renumbered, ...added.value.changes] }) : added;
      },
    };
  },
  updateRevision(id, patch) {
    return onUnreleased('commands.updateRevision', id, (revision) =>
      write(revision, {
        ...revision,
        label: patch.label ?? revision.label,
        description: patch.description ?? revision.description,
        pages: patch.pages ?? revision.pages,
      }),
    );
  },
  markChecked(id, by, on) {
    return onUnreleased('commands.markRevisionChecked', id, (revision) => {
      if (revision.status !== 'open') return failResult('revisionNotOpen', { id });
      if (on === '') return failResult('invalidDate', { field: 'revision.checkedOn' });
      return write(revision, { ...revision, status: 'checked', checkedBy: by, checkedOn: on });
    });
  },
  returnToOpen(id) {
    return onUnreleased('commands.returnRevisionToOpen', id, (revision) => {
      if (revision.status !== 'checked') return failResult('revisionNotChecked', { id });
      return write(revision, { ...revision, status: 'open', checkedBy: '', checkedOn: '' });
    });
  },
  releaseRevision(id, input) {
    return onUnreleased('commands.releaseRevision', id, (revision, { state }) => {
      if (state.settings.revisions.requireCheck && revision.status !== 'checked') {
        return failResult('revisionCheckRequired', { id });
      }
      if (input.releasedOn === '') {
        return failResult('invalidDate', { field: 'revision.releasedOn' });
      }
      return write(revision, {
        ...revision,
        status: 'released',
        releasedBy: input.releasedBy,
        releasedOn: input.releasedOn,
        pages: input.pages,
        stateChecksum: input.stateChecksum,
      });
    });
  },
  deleteOpenRevision(id, released) {
    return onUnreleased('commands.deleteOpenRevision', id, (revision, { state }) => {
      const predecessor = latestReleasedRevision(state);
      if (predecessor !== null) {
        if (released?.checksum !== predecessor.stateChecksum) {
          return failResult('revisionBaselineMissing', { id });
        }
        if (compareStates(released.state, state, released.project).changes.length > 0) {
          return failResult('revisionHasChanges', { id, label: predecessor.label });
        }
      }
      return write(revision, null);
    });
  },
};
