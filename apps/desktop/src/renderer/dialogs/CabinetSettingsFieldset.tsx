import { useTranslation } from 'react-i18next';
import { CabinetPotentialWirings, type CabinetPotentialWiring } from '@ecad/core/contracts';
import { Field } from '../ui/Modal';
import type { CabinetSettingsDraft } from './cabinetSettingsLogic';

const NumberKeys = [
  'fallbackWidth',
  'fallbackHeight',
  'fallbackTerminalWidth',
  'fallbackAccessoryWidth',
  'clearanceTop',
  'clearanceBottom',
  'clearanceLeft',
  'clearanceRight',
  'collisionTolerance',
  'ductMaxFillPercent',
  'lengthEndAllowance',
  'lengthTransitionAllowance',
  'lengthReservePercent',
] as const;

export interface CabinetSettingsFieldsetProps {
  readonly value: CabinetSettingsDraft;
  readonly onChange: (next: CabinetSettingsDraft) => void;
}

/** Projekteinstellungen „Schaltschrank“ (M8): Ersatzmaße, Abstände, Füllgrad, Längen, Durchmesser. */
export function CabinetSettingsFieldset({ value, onChange }: CabinetSettingsFieldsetProps) {
  const { t } = useTranslation();
  const row = (index: number, patch: { crossSection?: string; diameter?: string }): void => {
    onChange({
      ...value,
      wireDiameters: value.wireDiameters.map((w, i) => (i === index ? { ...w, ...patch } : w)),
    });
  };
  return (
    <fieldset data-testid="project-cabinet">
      <legend>{t('dialogs.project.cabinet.title')}</legend>
      <p className="hint">{t('dialogs.project.cabinet.assumptions')}</p>
      <div className="grid2">
        {NumberKeys.map((key) => (
          <Field key={key} label={t(`dialogs.project.cabinet.label.${key}`)}>
            <input
              data-testid={`project-cabinet-${key}`}
              inputMode="decimal"
              value={value[key]}
              onChange={(e) => {
                onChange({ ...value, [key]: e.target.value });
              }}
            />
          </Field>
        ))}
        <Field label={t('dialogs.project.cabinet.label.potentialWiring')}>
          <select
            data-testid="project-cabinet-potentialWiring"
            value={value.potentialWiring}
            onChange={(e) => {
              onChange({ ...value, potentialWiring: e.target.value as CabinetPotentialWiring });
            }}
          >
            {CabinetPotentialWirings.map((w) => (
              <option key={w} value={w}>
                {t(`dialogs.project.cabinet.potential.${w}`)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <details>
        <summary data-testid="project-cabinet-diameters">
          {t('dialogs.project.cabinet.diameters')}
        </summary>
        {value.wireDiameters.map((w, i) => (
          <div className="row" key={i}>
            <input
              aria-label={t('dialogs.project.cabinet.crossSection')}
              data-testid="project-cabinet-crossSection"
              inputMode="decimal"
              value={w.crossSection}
              onChange={(e) => {
                row(i, { crossSection: e.target.value });
              }}
            />
            <span>mm²</span>
            <input
              aria-label={t('dialogs.project.cabinet.diameter')}
              data-testid="project-cabinet-diameter"
              inputMode="decimal"
              value={w.diameter}
              onChange={(e) => {
                row(i, { diameter: e.target.value });
              }}
            />
            <span>mm</span>
            <button
              type="button"
              aria-label={t('dialogs.project.cabinet.removeRow')}
              onClick={() => {
                onChange({
                  ...value,
                  wireDiameters: value.wireDiameters.filter((_, j) => j !== i),
                });
              }}
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => {
            onChange({
              ...value,
              wireDiameters: [...value.wireDiameters, { crossSection: '', diameter: '' }],
            });
          }}
        >
          {t('dialogs.project.cabinet.addRow')}
        </button>
      </details>
    </fieldset>
  );
}
