/** Fehler aus Prüfung, Command und `DocumentAdapter.execute` auf die Fehlernamen der Plugin-API abbilden. */
import type { EcadError } from '../contracts/errors';
import type { PluginErrorName } from '../contracts/pluginApi';

/** Gründe, bei denen der Aufruf selbst falsch ist (unbekannte oder unpassende ID). */
const argumentReasons: ReadonlySet<string> = new Set([
  'unknownPage',
  'unknownObject',
  'unknownDevice',
  'wrongObjectKind',
  'unknownReference',
]);

export function pluginErrorName(error: EcadError): PluginErrorName {
  const reason = String(error.params?.['reason'] ?? '');
  switch (error.code) {
    case 'VALIDATION_FAILED':
      return reason === 'pluginLimit' ? 'LimitExceeded' : 'InvalidArgument';
    case 'NO_PROJECT_OPEN':
      return 'NoProject';
    case 'REVISION_CONFLICT':
      return 'Conflict';
    default:
      if (reason === 'revisionReleased' || reason === 'revisionChecked') return 'Locked';
      return argumentReasons.has(reason) ? 'InvalidArgument' : 'Rejected';
  }
}
