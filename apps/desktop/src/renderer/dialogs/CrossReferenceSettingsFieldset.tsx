import { useTranslation } from 'react-i18next';
import {
  ContactMirrorModes,
  ContinuationReferenceModes,
  CrossReferenceLimits,
  PotentialConnectorReferenceModes,
} from '@ecad/core/contracts';
import { Field } from '../ui/Modal';
import { parseMaxTargets, type CrossReferenceSettingsDraft } from './crossReferenceSettingsLogic';

export interface CrossReferenceSettingsFieldsetProps {
  readonly value: CrossReferenceSettingsDraft;
  readonly onChange: (next: CrossReferenceSettingsDraft) => void;
}

/** Projekteinstellungen „Querverweise“ (M4, ADR 0026/0027). */
export function CrossReferenceSettingsFieldset({
  value,
  onChange,
}: CrossReferenceSettingsFieldsetProps) {
  const { t } = useTranslation();
  const s = value.settings;
  const set = (patch: Partial<typeof s>): void => {
    onChange({ ...value, settings: { ...s, ...patch } });
  };
  const maxInvalid = parseMaxTargets(value.maxTargetsText) === null;
  return (
    <fieldset data-testid="project-cross-references">
      <legend>{t('dialogs.project.crossReferences.title')}</legend>
      <div className="grid2">
        <Field label={t('dialogs.project.crossReferences.contactMirror')}>
          <select
            data-testid="project-xref-contactMirror"
            value={s.contactMirror}
            onChange={(e) => {
              set({ contactMirror: e.target.value as typeof s.contactMirror });
            }}
          >
            {ContactMirrorModes.map((m) => (
              <option key={m} value={m}>
                {t(`dialogs.project.crossReferences.option.contactMirror.${m}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.project.crossReferences.maxTargetsPerText')}>
          <input
            data-testid="project-xref-maxTargetsPerText"
            inputMode="numeric"
            aria-invalid={maxInvalid}
            min={CrossReferenceLimits.maxTargetsPerTextMin}
            max={CrossReferenceLimits.maxTargetsPerTextMax}
            value={value.maxTargetsText}
            onChange={(e) => {
              onChange({ ...value, maxTargetsText: e.target.value });
            }}
          />
        </Field>
        <Field label={t('dialogs.project.crossReferences.continuations')}>
          <select
            data-testid="project-xref-continuations"
            value={s.continuations}
            onChange={(e) => {
              set({ continuations: e.target.value as typeof s.continuations });
            }}
          >
            {ContinuationReferenceModes.map((m) => (
              <option key={m} value={m}>
                {t(`dialogs.project.crossReferences.option.continuations.${m}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.project.crossReferences.potentialConnectors')}>
          <select
            data-testid="project-xref-potentialConnectors"
            value={s.potentialConnectors}
            onChange={(e) => {
              set({ potentialConnectors: e.target.value as typeof s.potentialConnectors });
            }}
          >
            {PotentialConnectorReferenceModes.map((m) => (
              <option key={m} value={m}>
                {t(`dialogs.project.crossReferences.option.potentialConnectors.${m}`)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {(
        [
          'contactMirrorConnectionNames',
          'contactMirrorFreeContacts',
          'showMainOnSecondary',
        ] as const
      ).map((key) => (
        <label key={key} className="radio-row">
          <input
            type="checkbox"
            data-testid={`project-xref-${key}`}
            checked={s[key]}
            // Freie Kontakte gibt es nur in der Tabelle (ADR 0091).
            disabled={key === 'contactMirrorFreeContacts' && s.contactMirror !== 'table'}
            onChange={(e) => {
              set({ [key]: e.target.checked });
            }}
          />
          {t(`dialogs.project.crossReferences.${key}`)}
        </label>
      ))}
    </fieldset>
  );
}
