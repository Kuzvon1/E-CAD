/** Revisionen: Befehle, Vergleich zweier Stände, Seitenliste, Indexvorschlag (M10, ADR 0060). */
export { latestReleasedRevision, latestRevision, revisionCommands } from './commands';
export { compareStates } from './compare';
export { subjectDesignation, subjectOfEntity, type States, type SubjectRef } from './describe';
export { RevisionChangedValue } from './fields';
export { suggestRevisionLabel } from './label';
export { initialRevisionPages, mergePageNotes } from './pages';
