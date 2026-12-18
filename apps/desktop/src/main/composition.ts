import type { Logger, ProjectStore } from '@ecad/core/contracts';
import { InMemoryProjectStore } from '../../test/fakes/InMemoryProjectStore';

export interface Composition {
  readonly store: ProjectStore;
}

export interface CompositionOptions {
  /** `<userData>/working` – Arbeitskopien der echten Persistenz (ab T3). */
  readonly workDir: string;
  readonly appVersion: string;
  readonly logger: Logger;
}

/**
 * Composition Root: die EINZIGE Stelle, die eine `ProjectStore`-Implementierung auswählt.
 * Phase A (T2): Speicher-Fake, weil `@ecad/db` noch nichts exportiert.
 * T3: durch `createProjectStore` aus `@ecad/db` ersetzen (`workDir`, `appVersion`, `logger.child('db')`).
 */
export function createComposition(options: CompositionOptions): Composition {
  options.logger.warn('using in-memory project store (phase A, nothing is persisted)');
  return { store: new InMemoryProjectStore({ appVersion: options.appVersion }) };
}
