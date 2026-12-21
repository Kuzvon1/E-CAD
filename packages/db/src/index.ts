import type { ProjectDocumentStoreFactory, ProjectStoreFactory } from '@ecad/core';
import { migrations } from './migrations/index';
import { createStore, type StoreInternals } from './store';

export { migrations, CURRENT_SCHEMA_VERSION } from './migrations/index';
export { createArticleLibraryStore } from './articleLibrary/index';

/** Persistenz-Contract (`ProjectStoreFactory`) mit der echten Migrationsliste. */
export const createProjectStore: ProjectDocumentStoreFactory = (options) =>
  createStore(options, { migrations });

/**
 * Nur für Tests: erlaubt synthetische Migrationslisten und ein ausgetauschtes Dateisystem.
 * Nicht von der App verwenden.
 */
export const createProjectStoreForTesting = (
  options: Parameters<ProjectStoreFactory>[0],
  internals: StoreInternals,
): ReturnType<ProjectStoreFactory> => createStore(options, internals);

export type { StoreInternals } from './store';
export type { DbFs, FsStat } from './fsFacade';
