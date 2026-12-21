import { ecadError, err, ok, validateDatasheetUrl } from '@ecad/core';
import type { EcadResult, Logger } from '@ecad/core/contracts';

export interface DatasheetDialogs {
  /** Native Rückfrage „Link im Browser öffnen?“ mit dem Host. `true` = öffnen. */
  confirmOpenDatasheet(host: string, url: string): Promise<boolean>;
}

export interface DatasheetOpener {
  openExternal(url: string): Promise<void>;
}

/**
 * Datenblatt-Link öffnen (IPC `article:open-datasheet`). Main prüft ERNEUT – unabhängig vom Validator der
 * IPC-Schicht: core-Regeln, `new URL`, nur http/https, keine Benutzerdaten. Erst nach der Rückfrage mit dem
 * Host wird `shell.openExternal` aufgerufen. Abbruch → CANCELLED.
 */
export async function openDatasheet(
  url: string,
  deps: {
    readonly dialogs: DatasheetDialogs;
    readonly opener: DatasheetOpener;
    readonly logger: Logger;
  },
): Promise<EcadResult<null>> {
  const checked = validateDatasheetUrl(url);
  if (!checked.ok || checked.value === '') {
    return err(ecadError('VALIDATION_FAILED', { reason: 'invalidUrl' }, 'datasheet url rejected'));
  }
  let parsed: URL;
  try {
    parsed = new URL(checked.value);
  } catch {
    return err(
      ecadError('VALIDATION_FAILED', { reason: 'invalidUrl' }, 'datasheet url unparseable'),
    );
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.hostname === ''
  ) {
    return err(ecadError('VALIDATION_FAILED', { reason: 'invalidUrl' }, 'datasheet url rejected'));
  }
  if (!(await deps.dialogs.confirmOpenDatasheet(parsed.host, parsed.href))) {
    return err(ecadError('CANCELLED'));
  }
  try {
    await deps.opener.openExternal(parsed.href);
  } catch (cause) {
    deps.logger.warn('opening datasheet failed', { cause });
    return err(ecadError('INTERNAL', undefined, 'openExternal failed'));
  }
  return ok(null);
}
