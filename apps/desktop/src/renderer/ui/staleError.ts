import { createContext, useContext } from 'react';

/**
 * Meldungen der Freigabesperre, die nicht mehr zutreffen (M10). Ein Fenster, dessen Änderung abgelehnt wurde,
 * behält seine Fehlermeldung; nach „Neue Revision“ oder „Zurück in Bearbeitung“ soll sie verschwinden.
 */
export const StaleErrorsContext = createContext<readonly string[]>([]);

/** `null`, wenn die Meldung inzwischen überholt ist. */
export function useCurrentError(error: string | null | undefined): string | null {
  const stale = useContext(StaleErrorsContext);
  if (error === null || error === undefined) return null;
  return stale.some((text) => error.includes(text)) ? null : error;
}
