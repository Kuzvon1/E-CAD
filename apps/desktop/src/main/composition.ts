import type { ArticleLibraryStore, Logger, ProjectDocumentStore } from '@ecad/core/contracts';
import { createArticleLibraryStore, createProjectStore } from '@ecad/db';
import { cleanupOrphanedWorkingCopies } from './workingCopies';

export interface Composition {
  readonly store: ProjectDocumentStore;
  /** Artikelstamm (M6, ADR 0034): öffnet Dateien `*.ecadparts`; nur Main verwendet ihn. */
  readonly articleStore: ArticleLibraryStore;
}

export interface CompositionOptions {
  /** `<userData>/working` – Arbeitskopien der Persistenz. */
  readonly workDir: string;
  readonly appVersion: string;
  /** Wurzel-Logger der App; der Store erhält davon den Kind-Logger `db`. */
  readonly logger: Logger;
}

/**
 * Composition Root: die EINZIGE Stelle, die eine `ProjectDocumentStore`-Implementierung auswählt.
 * Der In-Memory-Fake (`test/fakes`) wird nur in Tests verwendet.
 */
export function createComposition(options: CompositionOptions): Composition {
  cleanupOrphanedWorkingCopies({ workDir: options.workDir, logger: options.logger.child('db') });
  const store = createProjectStore({
    workDir: options.workDir,
    appVersion: options.appVersion,
    logger: options.logger.child('db'),
  });
  const articleStore = createArticleLibraryStore({
    logger: options.logger.child('db'),
    now: () => new Date(),
    appVersion: options.appVersion,
  });
  return { store, articleStore };
}
