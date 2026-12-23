import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { previewCustomRule } from '@ecad/core';
import {
  CustomRuleFields,
  RuleConfigLimits,
  RuleSeverities,
  type ConnectivityModel,
  type CustomRule,
  type CustomRuleCondition,
  type CustomRuleObject,
  type CustomRuleOperator,
  type DocumentState,
  type RuleSeverity,
} from '@ecad/core/contracts';
import { locationOf, messageText, ruleCheckInput } from '../ruleCheck/ruleCheckView';
import { pageLabelMap } from '../flows/pageLabels';
import { Field, Modal } from '../ui/Modal';
import {
  checkDraft,
  fieldType,
  fixedValues,
  formatDecimal,
  needsValue,
  newCondition,
  newDraft,
  normalizeCondition,
  offeredOperators,
  type RuleDraft,
} from './ruleSettingsLogic';

export interface CustomRuleDialogProps {
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel | null;
  /** `null` = neue Regel. */
  readonly initial: RuleDraft | null;
  /** `null` = gespeichert, sonst Fehlertext. */
  readonly onSave: (rule: CustomRule) => string | null;
  readonly onClose: () => void;
}

const Objects = Object.keys(CustomRuleFields) as CustomRuleObject[];

/** Formular für eine eigene Regel mit Vorschau der Treffer (ADR 0059). */
export function CustomRuleDialog(props: CustomRuleDialogProps) {
  const { state, connectivity } = props;
  const { t } = useTranslation();
  const separator = t('cabinet.decimalSeparator');
  const [draft, setDraft] = useState<RuleDraft>(() => {
    const base = props.initial ?? newDraft();
    return {
      ...base,
      conditions: base.conditions.map((c) =>
        fieldType(base.object, c.field) === 'number'
          ? { ...c, value: formatDecimal(c.value, separator) }
          : c,
      ),
    };
  });
  const [error, setError] = useState<string | null>(null);
  const checked = useMemo(() => checkDraft(draft), [draft]);
  // Die Vorschau braucht weder Name noch Meldungstext.
  const previewRule = useMemo(() => {
    const result = checkDraft({ ...draft, name: 'preview', message: '{designation}' });
    return 'rule' in result ? result.rule : null;
  }, [draft]);
  const preview = useMemo(() => {
    if (previewRule === null || connectivity === null) return null;
    return previewCustomRule(state, ruleCheckInput(state, connectivity), previewRule);
  }, [state, connectivity, previewRule]);
  const labels = useMemo(() => pageLabelMap(state), [state]);
  const translate = (key: string, params?: Record<string, unknown>): string =>
    params === undefined ? t(key) : t(key, params);

  const patch = (next: Partial<RuleDraft>): void => {
    setDraft((current) => ({ ...current, ...next }));
    setError(null);
  };
  const patchCondition = (index: number, next: Partial<CustomRuleCondition>): void => {
    patch({
      conditions: draft.conditions.map((c, i) =>
        i === index ? normalizeCondition(draft.object, { ...c, ...next }) : c,
      ),
    });
  };
  const save = (): void => {
    if ('reason' in checked) {
      setError(t(`quality.ruleForm.errors.${checked.reason}`));
      return;
    }
    setError(props.onSave(checked.rule));
  };
  const message = useRef<HTMLInputElement>(null);
  /** Platzhalter an der Schreibmarke einfügen; gespeichert wird der interne Name. */
  const insert = (text: string): void => {
    const input = message.current;
    const start = input?.selectionStart ?? draft.message.length;
    const end = input?.selectionEnd ?? start;
    patch({ message: `${draft.message.slice(0, start)}${text}${draft.message.slice(end)}` });
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + text.length, start + text.length);
    });
  };
  const placeholders = [
    ...new Set(['designation', ...Object.keys(CustomRuleFields[draft.object])]),
  ];

  return (
    <Modal
      title={t(props.initial === null ? 'quality.ruleForm.new' : 'quality.ruleForm.edit')}
      testId="custom-rule-dialog"
      onClose={props.onClose}
      onSubmit={save}
      submitLabel={t('quality.ruleForm.save')}
      error={error}
      wide
    >
      <Field label={t('quality.ruleForm.name')}>
        <input
          data-testid="custom-rule-name"
          value={draft.name}
          maxLength={RuleConfigLimits.nameMaxLength}
          autoFocus
          onChange={(e) => {
            patch({ name: e.target.value });
          }}
        />
      </Field>
      <div className="grid2">
        <Field label={t('quality.ruleForm.object')}>
          <select
            data-testid="custom-rule-object"
            value={draft.object}
            onChange={(e) => {
              const object = e.target.value as CustomRuleObject;
              patch({ object, conditions: [newCondition(object)] });
            }}
          >
            {Objects.map((object) => (
              <option key={object} value={object}>
                {t(`quality.objects.${object}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('quality.rules.severity')}>
          <select
            data-testid="custom-rule-severity"
            value={draft.severity}
            onChange={(e) => {
              patch({ severity: e.target.value as RuleSeverity });
            }}
          >
            {RuleSeverities.map((s) => (
              <option key={s} value={s}>
                {t(`quality.severity.${s}`)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label={t('quality.ruleForm.combine')}>
        <select
          data-testid="custom-rule-combine"
          value={draft.combine}
          onChange={(e) => {
            patch({ combine: e.target.value === 'any' ? 'any' : 'all' });
          }}
        >
          <option value="all">{t('quality.ruleForm.all')}</option>
          <option value="any">{t('quality.ruleForm.any')}</option>
        </select>
      </Field>

      {draft.conditions.map((condition, index) => {
        const number = String(index + 1);
        const label = (key: string): string => `${t(key)} ${number}`;
        const fixed = fixedValues(draft.object, condition.field);
        const valueName = (value: string): string =>
          fixed === null || fixed.labelPrefix === null ? value : t(`${fixed.labelPrefix}.${value}`);
        /** Gespeicherter Wert, den das Programm nicht (mehr) kennt, bleibt sichtbar und wählbar. */
        const choices = (selected: readonly string[]): readonly string[] => [
          ...(fixed?.values ?? []),
          ...selected.filter((v) => v !== '' && fixed?.values.includes(v) !== true),
        ];
        const chosen = condition.value
          .split(';')
          .map((v) => v.trim())
          .filter((v) => v !== '');
        return (
          <div key={index} className="quality-condition" data-testid="custom-rule-condition">
            <select
              data-testid="condition-field"
              aria-label={label('quality.ruleForm.field')}
              value={condition.field}
              onChange={(e) => {
                patchCondition(index, { ...newCondition(draft.object, e.target.value) });
              }}
            >
              {Object.keys(CustomRuleFields[draft.object]).map((field) => (
                <option key={field} value={field}>
                  {t(`quality.fields.${field}`)}
                </option>
              ))}
            </select>
            {condition.field === 'property' ? (
              <input
                data-testid="condition-property"
                aria-label={label('quality.ruleForm.propertyKey')}
                placeholder={t('quality.ruleForm.propertyKey')}
                value={condition.propertyKey}
                onChange={(e) => {
                  patchCondition(index, { propertyKey: e.target.value });
                }}
              />
            ) : null}
            <select
              data-testid="condition-operator"
              aria-label={label('quality.ruleForm.operator')}
              value={condition.operator}
              onChange={(e) => {
                patchCondition(index, { operator: e.target.value as CustomRuleOperator });
              }}
            >
              {offeredOperators(draft.object, condition.field, condition.operator).map(
                (operator) => (
                  <option key={operator} value={operator}>
                    {t(`quality.operators.${operator}`)}
                  </option>
                ),
              )}
            </select>
            {!needsValue(condition.operator) ? null : fixed === null ||
              !['equals', 'notEquals', 'oneOf'].includes(condition.operator) ? (
              <input
                data-testid="condition-value"
                aria-label={label('quality.ruleForm.value')}
                placeholder={t('quality.ruleForm.value')}
                value={condition.value}
                maxLength={RuleConfigLimits.valueMaxLength}
                onChange={(e) => {
                  patchCondition(index, { value: e.target.value });
                }}
              />
            ) : condition.operator === 'oneOf' ? (
              <fieldset className="quality-choices" data-testid="condition-choices">
                <legend>{label('quality.ruleForm.value')}</legend>
                {choices(chosen).map((value) => (
                  <label key={value} className="quality-inline">
                    <input
                      type="checkbox"
                      value={value}
                      checked={chosen.includes(value)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...chosen, value]
                          : chosen.filter((v) => v !== value);
                        patchCondition(index, { value: next.join(';') });
                      }}
                    />
                    {valueName(value)}
                  </label>
                ))}
              </fieldset>
            ) : (
              <select
                data-testid="condition-value"
                aria-label={label('quality.ruleForm.value')}
                value={condition.value}
                onChange={(e) => {
                  patchCondition(index, { value: e.target.value });
                }}
              >
                {condition.value === '' ? <option value="">–</option> : null}
                {choices([condition.value]).map((value) => (
                  <option key={value} value={value}>
                    {valueName(value)}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              data-testid="condition-remove"
              aria-label={label('quality.ruleForm.removeCondition')}
              title={t('quality.ruleForm.removeCondition')}
              disabled={draft.conditions.length === 1}
              onClick={() => {
                patch({ conditions: draft.conditions.filter((_, i) => i !== index) });
              }}
            >
              ×
            </button>
          </div>
        );
      })}
      <div>
        <button
          type="button"
          data-testid="condition-add"
          disabled={draft.conditions.length >= RuleConfigLimits.maxConditions}
          onClick={() => {
            patch({ conditions: [...draft.conditions, newCondition(draft.object)] });
          }}
        >
          {t('quality.ruleForm.addCondition')}
        </button>
      </div>
      {draft.conditions.some((c) => c.operator === 'matches' || c.operator === 'notMatches') ? (
        <p className="hint">{t('quality.ruleForm.patternHelp')}</p>
      ) : null}

      <Field label={t('quality.ruleForm.message')}>
        <input
          ref={message}
          data-testid="custom-rule-message"
          value={draft.message}
          maxLength={RuleConfigLimits.messageMaxLength}
          onChange={(e) => {
            patch({ message: e.target.value });
          }}
        />
      </Field>
      <div className="quality-placeholders" role="group" aria-label={t('quality.ruleForm.insert')}>
        <span className="hint">{t('quality.ruleForm.insert')}</span>
        {placeholders.map((name) => (
          <button
            key={name}
            type="button"
            data-testid="rule-placeholder"
            data-field={name}
            onClick={() => {
              insert(`{${name}}`);
            }}
          >
            {t(`quality.fields.${name}`)}
          </button>
        ))}
      </div>

      <div className="quality-preview" data-testid="custom-rule-preview" role="status">
        {preview === null ? (
          <p className="hint">{t('quality.ruleForm.previewIncomplete')}</p>
        ) : (
          <>
            <p data-testid="custom-rule-preview-count" data-count={preview.count}>
              {t('quality.ruleForm.previewCount', { total: preview.count })}
            </p>
            <ul>
              {preview.samples.map((sample) => (
                <li key={sample.key} data-testid="custom-rule-sample">
                  {/* Name und Text der Vorschau sind Platzhalter: nur das getroffene Objekt zeigen. */}
                  {sample.customRule?.text ?? messageText(translate, sample)}
                  <span className="hint"> {locationOf(state, sample, labels)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}
