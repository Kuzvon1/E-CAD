import { useTranslation } from 'react-i18next';
import {
  StripEntryNumberings,
  TerminalLabelModes,
  type StripEntryNumbering,
  type TerminalLabelMode,
  type TerminalSettings,
} from '@ecad/core/contracts';
import { Field } from '../ui/Modal';

export interface TerminalSettingsFieldsetProps {
  readonly value: TerminalSettings;
  readonly onChange: (next: TerminalSettings) => void;
}

/** Projekteinstellungen „Klemmen“ (M5): Nummerierung neuer Klemmen, Beschriftung, Endwinkel. */
export function TerminalSettingsFieldset({ value, onChange }: TerminalSettingsFieldsetProps) {
  const { t } = useTranslation();
  return (
    <fieldset data-testid="project-terminals">
      <legend>{t('dialogs.project.terminals.title')}</legend>
      <div className="grid2">
        <Field label={t('dialogs.project.terminals.entryNumbering')}>
          <select
            data-testid="project-terminals-entryNumbering"
            value={value.entryNumbering}
            onChange={(e) => {
              onChange({ ...value, entryNumbering: e.target.value as StripEntryNumbering });
            }}
          >
            {StripEntryNumberings.map((m) => (
              <option key={m} value={m}>
                {t(`dialogs.project.terminals.option.entryNumbering.${m}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.project.terminals.labelMode')}>
          <select
            data-testid="project-terminals-labelMode"
            value={value.labelMode}
            onChange={(e) => {
              onChange({ ...value, labelMode: e.target.value as TerminalLabelMode });
            }}
          >
            {TerminalLabelModes.map((m) => (
              <option key={m} value={m}>
                {t(`dialogs.project.terminals.option.labelMode.${m}`)}
              </option>
            ))}
          </select>
        </Field>
        <label className="checkbox">
          <input
            type="checkbox"
            data-testid="project-terminals-insertEndBrackets"
            checked={value.insertEndBrackets}
            onChange={(e) => {
              onChange({ ...value, insertEndBrackets: e.target.checked });
            }}
          />
          {t('dialogs.project.terminals.insertEndBrackets')}
        </label>
      </div>
    </fieldset>
  );
}
