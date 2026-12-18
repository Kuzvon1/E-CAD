import type { Logger, ProjectStore } from '@ecad/core/contracts';
import { createProjectStore } from '@ecad/db';
import { cleanupOrphanedWorkingCopies } from './workingCopies';

export interface Composition {
  readonly store: ProjectStore;
}

export interface CompositionOptions {
  /** `<userData>/working` – Arbeitskopien der Persistenz. */
  readonly workDir: string;
  readonly appVersion: string;
  /** Wurzel-Logger der App; der Store erhält davon den Kind-Logger `db`. */
  readonly logger: Logger;
}

/**
 * Composition Root: die EINZIGE Stelle, die eine `ProjectStore`-Implementierung auswählt.
 * Der In-Memory-Fake (`test/fakes`) wird nur in Tests verwendet.
 */
export function createComposition(options: CompositionOptions): Composition {
  cleanupOrphanedWorkingCopies({ workDir: options.workDir, logger: options.logger.child('db') });
  const store = createProjectStore({
    workDir: options.workDir,
    appVersion: options.appVersion,
    logger: options.logger.child('db'),
  });
  return { store };
}
