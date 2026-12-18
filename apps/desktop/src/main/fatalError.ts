import type { Logger } from '@ecad/core/contracts';

export interface FatalErrorHandlerDeps {
  readonly logger: Logger;
  /** Zeigt den (bereits übersetzten) Fehlerdialog; darf blockieren. */
  readonly showError: () => void;
  /** Beendet die App sofort und ohne Rückfragen (kein Schließen der Arbeitskopie). */
  readonly exit: (code: number) => void;
}

/**
 * Behandelt `uncaughtException`: protokollieren, Dialog zeigen, geordnet beenden.
 * Arbeitskopien werden dabei nicht gelöscht; der Stand bleibt für die Wiederherstellung erhalten.
 * Wiederholte Aufrufe (Folgefehler während des Dialogs) werden nur protokolliert.
 */
export function createFatalErrorHandler(deps: FatalErrorHandlerDeps): (cause: unknown) => void {
  let handling = false;
  return (cause) => {
    deps.logger.error('uncaught exception', { cause });
    if (handling) return;
    handling = true;
    try {
      deps.showError();
    } catch (dialogCause) {
      deps.logger.error('could not show fatal error dialog', { cause: dialogCause });
    }
    deps.exit(1);
  };
}
