import { useTranslation } from 'react-i18next';
import { PluginErrorNames } from '@ecad/core/contracts';
import type { PluginOutput } from './runner';

/** `Name: Meldung (line n)` aus der Sandbox in Teile zerlegen. */
export function parseScriptError(text: string): {
  readonly name: string;
  readonly detail: string;
  readonly line: number | null;
} {
  const lineMatch = / \(line (\d+)\)$/.exec(text);
  const body = (lineMatch === null ? text : text.slice(0, lineMatch.index)).replace(
    // Technischer Vorspann eines Übersetzungsfehlers, für den Anwender ohne Wert.
    "Failed to execute 'importScripts' on 'WorkerGlobalScope': ",
    '',
  );
  const nameMatch = /^([A-Za-z]{1,40}): ([\s\S]*)$/.exec(body);
  return {
    name: nameMatch?.[1] ?? '',
    detail: nameMatch?.[2] ?? body,
    line: lineMatch === null ? null : Number(lineMatch[1]),
  };
}

const KnownErrors: readonly string[] = [
  ...PluginErrorNames,
  'SyntaxError',
  'ReferenceError',
  'TypeError',
];

/** Ausgabezeilen: Protokoll, verständliche Fehlermeldungen mit Zeile, Ende eines Laufs. */
export function PluginOutputList({
  entries,
  testId,
}: {
  readonly entries: readonly PluginOutput[];
  readonly testId: string;
}) {
  const { t } = useTranslation();
  return (
    <ul className="plugin-output" data-testid={testId} aria-live="polite">
      {entries.map((entry) => {
        if (entry.kind === 'log') {
          return (
            <li key={entry.id}>
              <span className="detail">{entry.name}: </span>
              {entry.text}
            </li>
          );
        }
        if (entry.kind === 'done') {
          return (
            <li key={entry.id} className="detail">
              {t('plugins.output.done', { name: entry.name })}
            </li>
          );
        }
        if (entry.kind === 'ended') {
          return (
            <li key={entry.id} className={entry.reason === 'stopped' ? undefined : 'bad'}>
              {entry.name}: {t(`plugins.ended.${entry.reason}`)}
            </li>
          );
        }
        const error = parseScriptError(entry.text);
        const known = KnownErrors.includes(error.name) ? error.name : 'Error';
        return (
          <li key={entry.id} className="bad" data-testid="plugin-error">
            {entry.name}: {t(`plugins.errors.${known}`)}
            {error.line === null ? '' : ` ${t('plugins.output.line', { line: error.line })}`}
            <div className="detail">{error.detail}</div>
          </li>
        );
      })}
    </ul>
  );
}
