/** Bearbeitungsschutz nach Prüfung oder Freigabe (Contract `CheckEditAllowed`, ADR 0060). */
import type { CheckEditAllowed } from '../contracts/access';
import type { EntityKind } from '../contracts/changes';
import { invalidChange } from '../model/validate';
import { err, ok } from '../result';

/** Änderungen nur an diesen Arten sind auch bei gesperrtem Stand möglich. */
const AlwaysEditable: ReadonlySet<EntityKind> = new Set<EntityKind>(['revision', 'ruleException']);

export const checkEditAllowed: CheckEditAllowed = (state, changeSet) => {
  if (changeSet.changes.every((c) => AlwaysEditable.has(c.kind))) return ok(null);
  // Nicht freigegeben kann nur die letzte Revision sein; sie bestimmt den Stand.
  const lastId = state.getRevisionIds().at(-1);
  const status = lastId === undefined ? undefined : state.revisions.get(lastId)?.status;
  if (status === 'released') return err(invalidChange('revisionReleased'));
  if (status === 'checked') return err(invalidChange('revisionChecked'));
  return ok(null);
};
