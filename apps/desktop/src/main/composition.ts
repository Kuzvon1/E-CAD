import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger, ProjectStore } from '@ecad/core/contracts';
import { createProjectStore } from '@ecad/db';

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
/**
 * Entfernt verwaiste Arbeitskopien früherer Sitzungen (Absturz). Wegen des Single-Instance-Locks
 * (index.ts) gehört beim Start alles in `workDir` keiner laufenden Sitzung mehr.
 */
function removeOrphanedWorkingCopies(workDir: string, logger: Logger): void {
  try {
    mkdirSync(workDir, { recursive: true });
    for (const entry of readdirSync(workDir)) {
      rmSync(join(workDir, entry), { recursive: true, force: true });
      logger.info('removed orphaned working copy', { entry });
    }
  } catch (cause) {
    logger.warn('could not clean working directory', { cause });
  }
}

export function createComposition(options: CompositionOptions): Composition {
  removeOrphanedWorkingCopies(options.workDir, options.logger.child('db'));
  const store = createProjectStore({
    workDir: options.workDir,
    appVersion: options.appVersion,
    logger: options.logger.child('db'),
  });
  return { store };
}
