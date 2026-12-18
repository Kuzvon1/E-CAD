import type { Logger } from '@ecad/core/contracts';
import { DocumentIpcLimits } from '@ecad/core/contracts';

export interface FlushCoordinatorDeps {
  /** Sendet `document:flush-requested` an den Renderer; `false` = kein Renderer erreichbar. */
  readonly sendRequest: (requestId: string) => boolean;
  readonly logger: Logger;
  readonly timeoutMs?: number;
  readonly generateId?: () => string;
  /** Austauschbare Zeitgeber (Tests). */
  readonly setTimer?: (callback: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

/**
 * Flush-Handshake (ADR 0013): Main bittet den Renderer, offene Werkzeug-Transaktionen zu verwerfen und
 * ausstehende ChangeSets zu übertragen. Wartet höchstens `flushTimeoutMs`; danach geht es mit einer
 * Warnung im Log trotzdem weiter.
 */
export class FlushCoordinator {
  readonly #deps: FlushCoordinatorDeps;
  readonly #pending = new Map<string, () => void>();
  #counter = 0;

  constructor(deps: FlushCoordinatorDeps) {
    this.#deps = deps;
  }

  request(): Promise<void> {
    const requestId = this.#deps.generateId?.() ?? `flush-${String((this.#counter += 1))}`;
    return new Promise<void>((resolve) => {
      const setTimer = this.#deps.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
      const clearTimer =
        this.#deps.clearTimer ??
        ((h) => {
          clearTimeout(h as ReturnType<typeof setTimeout>);
        });
      const finish = (): void => {
        this.#pending.delete(requestId);
        clearTimer(timer);
        resolve();
      };
      const timer = setTimer(() => {
        this.#deps.logger.warn('flush timed out, continuing', { requestId });
        finish();
      }, this.#deps.timeoutMs ?? DocumentIpcLimits.flushTimeoutMs);
      this.#pending.set(requestId, finish);
      if (!this.#deps.sendRequest(requestId)) finish();
    });
  }

  /** `document:flush-completed` vom Renderer. Unbekannte IDs (verspätet) werden ignoriert. */
  complete(requestId: string): boolean {
    const finish = this.#pending.get(requestId);
    if (finish === undefined) return false;
    finish();
    return true;
  }
}
