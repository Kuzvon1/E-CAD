import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addRuleExceptions, deleteRuleExceptions, ruleExceptionParams } from '@ecad/core';
import type {
  Command,
  EcadError,
  EcadQualityApi,
  EcadSettingsApi,
  RuleMessage,
} from '@ecad/core/contracts';
import { RuleCheckPanel, type RuleCheckPanelProps } from '../panels/RuleCheckPanel';
import { ExceptionDialog } from '../quality/ExceptionDialog';
import { qualityUi } from '../quality/qualityUi';
import { messageText } from './ruleCheckView';

export interface RuleCheckAreaProps extends Omit<
  RuleCheckPanelProps,
  'onExcept' | 'onRemoveException' | 'onSettings'
> {
  readonly api: { readonly settings: EcadSettingsApi; readonly quality: EcadQualityApi };
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  /** Nach einer neuen oder aufgehobenen Ausnahme: neu prüfen, Filter behalten. */
  readonly onChanged: () => void;
}

/** Kalendertag des Rechners als `JJJJ-MM-TT`. */
export function today(now = new Date()): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${String(now.getFullYear())}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** Meldungsfenster samt „Ausnehmen …“. */
export const RuleCheckArea = memo(function RuleCheckArea(props: RuleCheckAreaProps) {
  const { t } = useTranslation();
  const [target, setTarget] = useState<RuleMessage | null>(null);
  const [userName, setUserName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const run = (command: Command): string | null => {
    const failure = props.execute(command);
    if (failure !== null) return props.describe(failure);
    props.onChanged();
    return null;
  };

  return (
    <>
      <RuleCheckPanel
        {...props}
        onExcept={(message) => {
          setError(null);
          setTarget(message);
          void props.api.settings.get().then((result) => {
            if (result.ok) setUserName(result.value.userName);
          });
        }}
        onRemoveException={(id) => {
          setError(run(deleteRuleExceptions([id])));
        }}
        onSettings={() => {
          qualityUi.openRuleSettings();
        }}
      />
      {error === null ? null : (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
      {target === null ? null : (
        <ExceptionDialog
          finding={messageText(
            (key, params) => (params === undefined ? t(key) : t(key, params)),
            target,
          )}
          userName={userName}
          onClose={() => {
            setTarget(null);
          }}
          onConfirm={({ reason, author }) => {
            const failure = run(
              addRuleExceptions([
                {
                  key: target.key,
                  code: target.code,
                  params: ruleExceptionParams(target.params),
                  reason,
                  author,
                  createdOn: today(),
                },
              ]),
            );
            if (failure !== null) return failure;
            // Der Name ist eine Einstellung der App, nicht des Projekts; ein Fehlschlag stört nicht.
            if (author !== userName) void props.api.quality.setUserName({ userName: author });
            setTarget(null);
            return null;
          }}
        />
      )}
    </>
  );
});
