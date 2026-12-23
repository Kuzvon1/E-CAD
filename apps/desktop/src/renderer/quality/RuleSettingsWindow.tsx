import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createCustomRule,
  deleteCustomRules,
  deleteRuleExceptions,
  importRuleFile,
  updateCustomRule,
  updateSettings,
} from '@ecad/core';
import {
  NormRuleSources,
  RuleSeverities,
  type Command,
  type ConnectivityModel,
  type CustomRule,
  type DocumentState,
  type EcadError,
  type EcadQualityApi,
  type EntityId,
  type RuleCode,
  type RuleFile,
  type RuleSeverity,
} from '@ecad/core/contracts';
import { Modal } from '../ui/Modal';
import { CommitInput } from '../terminals/CommitInput';
import { CustomRuleDialog } from './CustomRuleDialog';
import {
  ConfigurableRuleCodes,
  effectiveSetting,
  formatDecimal,
  parseTextHeight,
  ruleFileOf,
  withRuleSetting,
  type RuleDraft,
} from './ruleSettingsLogic';
import './quality.css';

export interface RuleSettingsWindowProps {
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel | null;
  readonly api: EcadQualityApi;
  readonly projectName: string;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
}

interface ImportPreview {
  readonly fileName: string;
  readonly file: RuleFile;
  readonly warnings: readonly string[];
}

/** Fenster „Regelprüfung einrichten“: Regeln schalten, eigene Regeln, Ausnahmen, Regeldatei. */
export function RuleSettingsWindow(props: RuleSettingsWindowProps) {
  const { state, describe } = props;
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Geöffnetes Regelformular: `id: null` = neue Regel. */
  const [editing, setEditing] = useState<{
    readonly id: EntityId | null;
    readonly draft: RuleDraft | null;
  } | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const settings = state.settings.ruleCheck;
  const translate = (key: string, params?: Record<string, unknown>): string =>
    params === undefined ? t(key) : t(key, params);
  const separator = t('cabinet.decimalSeparator');

  const run = (command: Command): boolean => {
    const failure = props.execute(command);
    setError(failure === null ? null : describe(failure));
    setNotice(null);
    return failure === null;
  };

  const rows = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return ConfigurableRuleCodes.map((code) => ({
      code,
      text: t(`ruleCheck.description.${code}`),
      source: (NormRuleSources as Partial<Record<RuleCode, string>>)[code],
    })).filter(
      (r) =>
        needle === '' ||
        `${r.text} ${r.code} ${r.source ?? ''}`.toLocaleLowerCase().includes(needle),
    );
  }, [search, t]);

  const customRules = useMemo(
    () => [...state.customRules.values()].sort((a, b) => a.name.localeCompare(b.name)),
    [state],
  );
  const exceptions = useMemo(
    () => [...state.ruleExceptions.values()].sort((a, b) => a.key.localeCompare(b.key)),
    [state],
  );

  const exportFile = async (): Promise<void> => {
    setError(null);
    setNotice(null);
    const result = await props.api.exportRules({
      file: ruleFileOf(settings, state.customRules.values()),
      suggestedName: props.projectName,
    });
    if (result.ok) setNotice(t('quality.rules.exported'));
    else if (result.error.code !== 'CANCELLED') setError(describe(result.error));
  };

  const importFile = async (): Promise<void> => {
    setError(null);
    setNotice(null);
    const result = await props.api.importRules(undefined);
    if (result.ok) setPreview(result.value);
    else if (result.error.code !== 'CANCELLED') setError(fileError(result.error));
  };

  /** Fehler in einer einzelnen Regel der Datei: Name und Grund nennen. */
  const fileError = (failure: EcadError): string => {
    const reason = failure.params?.['reason'];
    const name = failure.params?.['name'];
    const known = `quality.ruleForm.errors.${String(reason)}`;
    if (typeof reason !== 'string' || !i18n.exists(known)) return describe(failure);
    return typeof name === 'string' && name !== ''
      ? t('quality.import.ruleError', { name, text: t(known) })
      : t('quality.import.unnamedRuleError', { text: t(known) });
  };

  const saveRule = (rule: CustomRule): string | null => {
    const body: RuleDraft = {
      name: rule.name,
      enabled: rule.enabled,
      severity: rule.severity,
      object: rule.object,
      combine: rule.combine,
      conditions: rule.conditions,
      message: rule.message,
    };
    const id = editing?.id ?? null;
    const failure = props.execute(
      id === null ? createCustomRule(body) : updateCustomRule(id, body),
    );
    if (failure !== null) return describe(failure);
    setEditing(null);
    return null;
  };

  const replaced =
    preview === null
      ? []
      : preview.file.customRules.filter((r) => customRules.some((c) => c.name === r.name));

  return (
    <>
      <Modal
        title={t('quality.rules.title')}
        testId="rule-settings"
        onClose={props.onClose}
        error={error}
        wide
      >
        <p className="hint" data-testid="rule-norm-notice">
          {t('quality.normNotice')}
        </p>
        <input
          type="search"
          data-testid="rule-settings-search"
          aria-label={t('quality.rules.search')}
          placeholder={t('quality.rules.search')}
          value={search}
          autoFocus
          onChange={(e) => {
            setSearch(e.target.value);
          }}
        />
        <div className="quality-scroll">
          <table className="quality-table">
            <thead>
              <tr>
                <th>{t('quality.rules.enabled')}</th>
                <th>{t('quality.rules.rule')}</th>
                <th>{t('quality.rules.severity')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const current = effectiveSetting(settings, row.code);
                const change = (next: ReturnType<typeof withRuleSetting>): void => {
                  run(updateSettings({ ruleCheck: next }));
                };
                return (
                  <tr key={row.code} data-testid="rule-setting" data-code={row.code}>
                    <td>
                      <input
                        type="checkbox"
                        data-testid="rule-setting-enabled"
                        aria-label={`${t('quality.rules.enabled')}: ${row.text}`}
                        checked={current.enabled}
                        onChange={(e) => {
                          change(
                            withRuleSetting(settings, row.code, { enabled: e.target.checked }),
                          );
                        }}
                      />
                    </td>
                    <td>
                      {row.text}
                      {row.source === undefined ? null : (
                        <span className="hint">
                          {' '}
                          {t('quality.rules.source', { name: row.source })}
                        </span>
                      )}
                      {row.code === 'norm.textHeight' ? (
                        <label className="quality-inline">
                          {t('quality.rules.minTextHeight')}
                          <CommitInput
                            testId="rule-min-text-height"
                            label={t('quality.rules.minTextHeight')}
                            inputMode="decimal"
                            value={formatDecimal(settings.minTextHeight / 100, separator)}
                            onCommit={(text) => {
                              const value = parseTextHeight(text);
                              if (value === null) {
                                setError(t('quality.rules.minTextHeightInvalid'));
                                return;
                              }
                              run(
                                updateSettings({
                                  ruleCheck: { ...settings, minTextHeight: value },
                                }),
                              );
                            }}
                          />
                        </label>
                      ) : null}
                    </td>
                    <td>
                      <select
                        data-testid="rule-setting-severity"
                        aria-label={`${t('quality.rules.severity')}: ${row.text}`}
                        value={current.severity}
                        onChange={(e) => {
                          change(
                            withRuleSetting(settings, row.code, {
                              severity: e.target.value as RuleSeverity,
                            }),
                          );
                        }}
                      >
                        {RuleSeverities.map((s) => (
                          <option key={s} value={s}>
                            {t(`quality.severity.${s}`)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <button
                        type="button"
                        data-testid="rule-setting-default"
                        aria-label={`${t('quality.rules.default')}: ${row.text}`}
                        disabled={!current.changed}
                        onClick={() => {
                          change(withRuleSetting(settings, row.code, null));
                        }}
                      >
                        {t('quality.rules.default')}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 ? <p className="hint">{t('quality.rules.noMatch')}</p> : null}
        </div>

        <h3>{t('quality.custom.title')}</h3>
        {customRules.length === 0 ? <p className="hint">{t('quality.custom.none')}</p> : null}
        {customRules.map((rule) => (
          <div key={rule.id} className="quality-item" data-testid="custom-rule">
            <label className="quality-inline">
              <input
                type="checkbox"
                checked={rule.enabled}
                aria-label={`${t('quality.rules.enabled')}: ${rule.name}`}
                onChange={(e) => {
                  run(updateCustomRule(rule.id, { enabled: e.target.checked }));
                }}
              />
              <span>{rule.name}</span>
            </label>
            <span className="hint">
              {t(`quality.objects.${rule.object}`)}, {t(`quality.severity.${rule.severity}`)}
            </span>
            <span className="quality-actions">
              <button
                type="button"
                data-testid="custom-rule-edit"
                onClick={() => {
                  setEditing({ id: rule.id, draft: rule });
                }}
              >
                {t('quality.custom.edit')}
              </button>
              <button
                type="button"
                data-testid="custom-rule-delete"
                onClick={() => {
                  run(deleteCustomRules([rule.id]));
                }}
              >
                {t('quality.custom.delete')}
              </button>
            </span>
          </div>
        ))}
        <div>
          <button
            type="button"
            data-testid="custom-rule-new"
            onClick={() => {
              setEditing({ id: null, draft: null });
            }}
          >
            {t('quality.custom.new')}
          </button>
        </div>

        <h3>{t('quality.exceptions.title')}</h3>
        {exceptions.length === 0 ? <p className="hint">{t('quality.exceptions.none')}</p> : null}
        {exceptions.map((exception) => (
          <div key={exception.id} className="quality-item" data-testid="rule-exception">
            <span>
              {t(`ruleCheck.description.${exception.code}`, { defaultValue: exception.code })}
            </span>
            <span className="hint">{exceptionNote(translate, exception)}</span>
            <span className="quality-actions">
              <button
                type="button"
                onClick={() => {
                  run(deleteRuleExceptions([exception.id]));
                }}
              >
                {t('quality.exceptions.remove')}
              </button>
            </span>
          </div>
        ))}

        <h3>{t('quality.rules.file')}</h3>
        <div className="quality-inline">
          <button type="button" data-testid="rules-import" onClick={() => void importFile()}>
            {t('quality.rules.import')}
          </button>
          <button type="button" data-testid="rules-export" onClick={() => void exportFile()}>
            {t('quality.rules.export')}
          </button>
          {notice === null ? null : <span role="status">{notice}</span>}
        </div>
      </Modal>

      {editing === null ? null : (
        <CustomRuleDialog
          state={state}
          connectivity={props.connectivity}
          initial={editing.draft}
          onSave={saveRule}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}

      {preview === null ? null : (
        <Modal
          title={t('quality.import.title')}
          testId="rules-import-preview"
          onClose={() => {
            setPreview(null);
          }}
          onSubmit={() => {
            const done = run(importRuleFile(preview.file));
            setPreview(null);
            if (done) setNotice(t('quality.import.done'));
          }}
          submitLabel={t('quality.import.apply')}
        >
          <p>{preview.fileName}</p>
          <p data-testid="rules-import-summary">
            {t('quality.import.summary', {
              total: preview.file.customRules.length,
              replaced: replaced.length,
            })}
          </p>
          {replaced.length === 0 ? null : (
            <p className="hint">{replaced.map((r) => r.name).join(', ')}</p>
          )}
          <p className="hint">{t('quality.import.settings')}</p>
          {preview.warnings.length === 0 ? null : (
            <div data-testid="rules-import-warnings">
              <p>{t('quality.import.warnings')}</p>
              <ul className="quality-scroll">
                {preview.warnings.map((warning, index) => (
                  <li key={index}>{warningText(translate, warning)}</li>
                ))}
              </ul>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}

type Translate = (key: string, params?: Record<string, unknown>) => string;

/** „Begründung (Name, Datum)“. */
export function exceptionNote(
  t: Translate,
  exception: { readonly reason: string; readonly author: string; readonly createdOn: string },
): string {
  const by = [exception.author, exception.createdOn].filter((v) => v !== '').join(', ');
  return t('quality.exceptions.note', { reason: exception.reason, by });
}

/** Die Ladetoleranz (ADR 0023) meldet englische Kurztexte; bekannte werden übersetzt. */
export function warningText(t: Translate, warning: string): string {
  const match = /^unknown (field|rule code) ignored: (.*)$/.exec(warning);
  if (match === null) return warning;
  return t(match[1] === 'field' ? 'quality.import.unknownField' : 'quality.import.unknownRule', {
    name: match[2],
  });
}
