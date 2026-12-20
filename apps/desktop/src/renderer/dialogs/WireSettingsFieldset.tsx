import { useTranslation } from 'react-i18next';
import { formatWireNumber, validateWireNumberTemplate, WireNumberTemplateLimits } from '@ecad/core';
import {
  JunctionStyles,
  WireNumberingModes,
  WireNumberingPotentialModes,
  WireRoutingModes,
  type EcadError,
  type WireSettings,
} from '@ecad/core/contracts';
import { Field } from '../ui/Modal';
import { WireColorChoices, crossSectionChoices, formatCrossSection } from '../panels/wireValues';

export interface WireSettingsFieldsetProps {
  readonly value: WireSettings;
  readonly language: string;
  readonly onChange: (next: WireSettings) => void;
  readonly describe: (error: EcadError) => string;
}

/** Beispielwerte für die Vorschau der Nummernvorlage. */
const ExampleValues = {
  counter: 1,
  pageNumber: '3',
  page: '=A1+S1/3',
  column: '4',
  row: 'B',
  potential: '',
} as const;

/** Prüft die Vorlage (Fehlertext) bzw. `null` bei gültiger Vorlage. */
export function wireTemplateError(
  template: string,
  describe: (error: EcadError) => string,
): string | null {
  const result = validateWireNumberTemplate(template);
  return result.ok ? null : describe(result.error);
}

function clampInt(text: string, min: number, max: number, fallback: number): number {
  const n = Number(text);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Projekteinstellungen „Leitungen“ (ADR 0021): Nummerierung, Vorgaben, Darstellung. */
export function WireSettingsFieldset({
  value,
  language,
  onChange,
  describe,
}: WireSettingsFieldsetProps) {
  const { t } = useTranslation();
  const numbering = value.numbering;
  const templateError = wireTemplateError(numbering.template, describe);
  const example = templateError === null ? formatWireNumber(numbering, ExampleValues) : '';
  const setNumbering = (patch: Partial<WireSettings['numbering']>): void => {
    onChange({ ...value, numbering: { ...numbering, ...patch } });
  };
  return (
    <fieldset data-testid="project-wires">
      <legend>{t('dialogs.project.wires.title')}</legend>
      <div className="grid2">
        <Field label={t('dialogs.project.wires.mode')}>
          <select
            data-testid="project-wires-mode"
            value={numbering.mode}
            onChange={(e) => {
              setNumbering({ mode: e.target.value as WireSettings['numbering']['mode'] });
            }}
          >
            {WireNumberingModes.map((v) => (
              <option key={v} value={v}>
                {t(`dialogs.project.wires.modeOption.${v}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.project.wires.potentialNets')}>
          <select
            data-testid="project-wires-potentialNets"
            value={numbering.potentialNets}
            onChange={(e) => {
              setNumbering({
                potentialNets: e.target.value as WireSettings['numbering']['potentialNets'],
              });
            }}
          >
            {WireNumberingPotentialModes.map((v) => (
              <option key={v} value={v}>
                {t(`dialogs.project.wires.potentialNetsOption.${v}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.project.wires.template')}>
          <input
            data-testid="project-wires-template"
            value={numbering.template}
            maxLength={WireNumberTemplateLimits.maxLength}
            onChange={(e) => {
              setNumbering({ template: e.target.value });
            }}
          />
        </Field>
        <Field label={t('dialogs.project.wires.example')}>
          <output data-testid="project-wires-example">
            {templateError === null ? example : '–'}
          </output>
        </Field>
        <Field label={t('dialogs.project.wires.counterStart')}>
          <input
            data-testid="project-wires-counterStart"
            inputMode="numeric"
            value={String(numbering.counterStart)}
            onChange={(e) => {
              setNumbering({
                counterStart: clampInt(
                  e.target.value,
                  0,
                  WireNumberTemplateLimits.counterMax,
                  numbering.counterStart,
                ),
              });
            }}
          />
        </Field>
        <Field label={t('dialogs.project.wires.counterDigits')}>
          <input
            data-testid="project-wires-counterDigits"
            inputMode="numeric"
            value={String(numbering.counterDigits)}
            onChange={(e) => {
              setNumbering({
                counterDigits: clampInt(
                  e.target.value,
                  0,
                  WireNumberTemplateLimits.digitsMax,
                  numbering.counterDigits,
                ),
              });
            }}
          />
        </Field>
        <Field label={t('dialogs.project.wires.defaultCrossSection')}>
          <select
            data-testid="project-wires-defaultCrossSection"
            value={value.defaultCrossSection === null ? '' : String(value.defaultCrossSection)}
            onChange={(e) => {
              onChange({
                ...value,
                defaultCrossSection: e.target.value === '' ? null : Number(e.target.value),
              });
            }}
          >
            <option value="">{t('inspector.option.notSet')}</option>
            {crossSectionChoices(value.defaultCrossSection).map((v) => (
              <option key={v} value={String(v)}>
                {formatCrossSection(v, language)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.project.wires.defaultColor')}>
          <select
            data-testid="project-wires-defaultColor"
            value={value.defaultColor ?? ''}
            onChange={(e) => {
              onChange({ ...value, defaultColor: e.target.value === '' ? null : e.target.value });
            }}
          >
            <option value="">{t('inspector.option.notSet')}</option>
            {WireColorChoices.map((c) => (
              <option key={c} value={c}>
                {t(`inspector.option.wireColor.${c}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.project.wires.junctionStyle')}>
          <select
            data-testid="project-wires-junctionStyle"
            value={value.junctionStyle}
            onChange={(e) => {
              onChange({
                ...value,
                junctionStyle: e.target.value as WireSettings['junctionStyle'],
              });
            }}
          >
            {JunctionStyles.map((v) => (
              <option key={v} value={v}>
                {t(`inspector.option.junctionStyle.${v}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('dialogs.project.wires.defaultRouting')}>
          <select
            data-testid="project-wires-defaultRouting"
            value={value.defaultRouting}
            onChange={(e) => {
              onChange({
                ...value,
                defaultRouting: e.target.value as WireSettings['defaultRouting'],
              });
            }}
          >
            {WireRoutingModes.map((v) => (
              <option key={v} value={v}>
                {t(`inspector.option.wireRouting.${v}`)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {templateError === null ? null : (
        <p className="hint error" data-testid="project-wires-template-error">
          {templateError}
        </p>
      )}
      {(
        [
          ['numberOnDraw', numbering.numberOnDraw],
          ['showWireNumbers', value.showWireNumbers],
        ] as const
      ).map(([key, checked]) => (
        <label key={key} className="radio-row">
          <input
            type="checkbox"
            data-testid={`project-wires-${key}`}
            checked={checked}
            onChange={(e) => {
              if (key === 'numberOnDraw') setNumbering({ numberOnDraw: e.target.checked });
              else onChange({ ...value, showWireNumbers: e.target.checked });
            }}
          />
          {t(`dialogs.project.wires.${key}`)}
        </label>
      ))}
    </fieldset>
  );
}
