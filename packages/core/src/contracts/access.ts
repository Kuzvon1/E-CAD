import type { ChangeSet } from './changes';
import type { DocumentState } from './commands';
import type { EcadResult } from './errors';

/** Bearbeitungsschutz nach Prüfung oder Freigabe einer Revision (M10, docs/adr/0060-revisionen-und-staende.md). */

/**
 * core `checkEditAllowed`: einzige Stelle, die über eine Änderung entscheidet, auch für Undo, Redo und Import.
 * Fehler `INVALID_DOCUMENT_CHANGE` mit `params.reason` `revisionReleased` bzw. `revisionChecked`: erst eine neue
 * Revision beginnen bzw. zurück in Bearbeitung. Ausgenommen sind Änderungen nur an `revision` und
 * `ruleException`.
 */
export type CheckEditAllowed = (state: DocumentState, changeSet: ChangeSet) => EcadResult<null>;
