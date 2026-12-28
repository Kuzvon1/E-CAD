import type { ProjectDocumentStoreFactory } from '@ecad/core';
import { migrations } from './migrations/index';
import { createStore, type StoreInternals } from './store';

export { migrations, CURRENT_SCHEMA_VERSION } from './migrations/index';
export { createArticleLibraryStore } from './articleLibrary/index';
export { readWorkCopyContent } from './documentReader';

/** Persistenz-Contract (`ProjectStoreFactory`) mit der echten Migrationsliste. */
export const createProjectStore: ProjectDocumentStoreFactory = (options) =>
  createStore(options, { migrations });

/**
 * Nur für Tests: erlaubt synthetische Migrationslisten und ein ausgetauschtes Dateisystem.
 * Nicht von der App verwenden.
 */
export const createProjectStoreForTesting = (
  options: Parameters<ProjectDocumentStoreFactory>[0],
  internals: StoreInternals,
): ReturnType<ProjectDocumentStoreFactory> => createStore(options, internals);

export type { StoreInternals } from './store';
export type { DbFs, FsStat } from './fsFacade';
