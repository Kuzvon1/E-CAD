/**
 * Absturz des Fensters (ADR 0073): Die Arbeitskopie ist noch offen. Angeboten wird Neuladen oder Beenden. Beenden
 * schließt die Sitzung nicht, damit der Stand beim nächsten Start wieder angeboten wird.
 */
import type { Logger } from '@ecad/core/contracts';
import { createCrashGuard } from './crashGuard';

export interface RendererCrashDialogs {
  confirmReload(): Promise<boolean>;
  showRepeatedCrash(): Promise<void>;
}

export interface RendererCrashDeps {
  readonly dialogs: RendererCrashDialogs;
  readonly reload: () => void;
  /** Beendet ohne Schließen der Arbeitskopie. */
  readonly exit: () => void;
  readonly logger: Logger;
  readonly now?: () => number;
}

export function createRendererCrashHandler(deps: RendererCrashDeps): (reason: string) => void {
  const guard = createCrashGuard(deps.now);
  let asking = false;
  return (reason) => {
    if (reason === 'clean-exit') return;
    const offer = guard.shouldOfferReload();
    if (asking) return;
    asking = true;
    void (async () => {
      try {
        if (offer && (await deps.dialogs.confirmReload())) {
          deps.reload();
          return;
        }
        if (!offer) await deps.dialogs.showRepeatedCrash();
        deps.exit();
      } catch (cause) {
        deps.logger.error('renderer crash handling failed', { cause });
      } finally {
        asking = false;
      }
    })();
  };
}
