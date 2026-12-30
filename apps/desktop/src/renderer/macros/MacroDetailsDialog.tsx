/**
 * „Angaben ändern“ (M15, ADR 0098): Name, Ordner, Beschreibung, Stichwörter, Abfragen und Wertesätze, ohne
 * Werkstatt. Geschrieben wird dieselbe Datei; wurde sie inzwischen geändert, fragt das Fenster nach.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { updateMacroDetails } from '@ecad/core';
import type { EcadError, EcadExtensionApi, Language, Macro } from '@ecad/core/contracts';
import { WireColorChoices } from '../panels/wireValues';
import { Field, Modal } from '../ui/Modal';
import { detailsForm, detailsPatch, displayValue, type DetailsForm } from './detailsModel';
import { asNewMacro, macroChecksum, storedMacro } from './workshopModel';

export interface MacroDetailsDialogProps {
  readonly macro: Macro;
  readonly categories: readonly string[];
  readonly language: Language;
  readonly api: Pick<EcadExtensionApi, 'getMacro' | 'saveMacro'>;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
  readonly onSaved: (macro: Macro) => void;
}

interface Conflict {
  readonly macro: Macro;
  readonly missing: boolean;
}

export function MacroDetailsDialog(props: MacroDetailsDialogProps) {
  const { macro, api, language } = props;
  const { t } = useTranslation();
  const [form, setForm] = useState<DetailsForm>(() => detailsForm(macro, language));
  /** Stand beim Öffnen; danach darf niemand unbemerkt überschrieben werden. */
  const [checksum] = useState(() => macroChecksum(macro));
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const change = (patch: Partial<DetailsForm>): void => {
    setForm((current) => ({ ...current, ...patch }));
    setError(null);
    setConflict(null);
  };

  const write = async (next: Macro): Promise<void> => {
    setBusy(true);
    const saved = await api.saveMacro({ macro: next });
    setBusy(false);
    if (!saved.ok) {
      setError(props.describe(saved.error));
      return;
    }
    props.onSaved(next);
  };

  const submit = async (): Promise<void> => {
    if (busy) return;
    const built = detailsPatch(macro, form);
    if ('problem' in built) {
      setError(t(built.problem.key, { ...built.problem }));
      return;
    }
    const next = updateMacroDetails(macro, built.patch);
    if (!next.ok) {
      setError(props.describe(next.error));
      return;
    }
    const stored = await storedMacro(api, macro.id);
    if (!stored.ok) {
      setError(props.describe(stored.error));
      return;
    }
    if (conflict === null && (stored.value.missing || stored.value.checksum !== checksum)) {
      setConflict({ macro: next.value, missing: stored.value.missing });
      return;
    }
    await write(next.value);
  };

  const setPlaceholder = (key: string, patch: { label?: string; value?: string }): void => {
    change({
      placeholders: form.placeholders.map((p) => (p.key === key ? { ...p, ...patch } : p)),
    });
  };
  const setValueSet = (index: number, patch: Partial<DetailsForm['valueSets'][number]>): void => {
    change({
      valueSets: form.valueSets.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    });
  };
  const byKey = new Map(macro.placeholders.map((p) => [p.key, p] as const));
  const articles = macro.content.articles ?? [];

  /** Eingabe eines Werts in der Art der Abfrage. */
  const valueInput = (
    key: string,
    value: string,
    label: string,
    testId: string,
    onChange: (next: string) => void,
  ) => {
    const kind = byKey.get(key)?.kind;
    if (kind === 'color' || kind === 'article') {
      return (
        <select
          data-testid={testId}
          aria-label={label}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        >
          {kind === 'color'
            ? [...new Set(['', ...WireColorChoices, value])].map((c) => (
                <option key={c} value={c}>
                  {c === '' ? t('inspector.option.notSet') : c}
                </option>
              ))
            : articles.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.manufacturer} {a.orderNumber}
                </option>
              ))}
        </select>
      );
    }
    return (
      <input
        data-testid={testId}
        aria-label={label}
        value={value}
        maxLength={500}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    );
  };

  return (
    <Modal
      title={t('macros.details.title', { name: macro.name })}
      testId="macro-details"
      wide
      onClose={props.onClose}
      onSubmit={() => void submit()}
      submitLabel={t(conflict === null ? 'macros.details.submit' : 'macros.workshop.replace')}
      submitDisabled={busy}
      error={error}
    >
      {conflict === null ? null : (
        <div data-testid="macro-details-changed">
          <p className="macro-bad" role="alert">
            {t(conflict.missing ? 'macros.workshop.deletedMeanwhile' : 'macros.changedMeanwhile')}
          </p>
          <p>{t('macros.workshop.changedChoice')}</p>
          <button
            type="button"
            data-testid="macro-save-as-new"
            onClick={() => {
              void write(
                asNewMacro(conflict.macro, t('macros.workshop.copySuffix'), crypto.randomUUID()),
              );
            }}
          >
            {t('macros.workshop.saveAsNew')}
          </button>
        </div>
      )}
      <div className="macro-head">
        <div>
          <Field label={t('macros.name')}>
            <input
              data-testid="macro-details-name"
              autoFocus
              value={form.name}
              maxLength={100}
              onChange={(e) => {
                change({ name: e.target.value });
              }}
            />
          </Field>
          <Field label={t('macros.create.category')}>
            <input
              data-testid="macro-details-category"
              list="macro-details-categories"
              placeholder={t('macros.create.categoryHint')}
              value={form.category}
              maxLength={100}
              onChange={(e) => {
                change({ category: e.target.value });
              }}
            />
          </Field>
          <datalist id="macro-details-categories">
            {props.categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <Field label={t('macros.details.keywords')}>
            <input
              data-testid="macro-details-keywords"
              placeholder={t('macros.details.keywordsHint')}
              value={form.keywords}
              onChange={(e) => {
                change({ keywords: e.target.value });
              }}
            />
          </Field>
        </div>
        <div>
          <Field label={t('macros.create.description')}>
            <textarea
              data-testid="macro-details-description"
              rows={6}
              value={form.description}
              maxLength={1000}
              onChange={(e) => {
                change({ description: e.target.value });
              }}
            />
          </Field>
        </div>
      </div>

      <div className="macro-section">
        <h3>{t('macros.details.placeholders')}</h3>
        {form.placeholders.length === 0 ? (
          <p className="hint">{t('macros.details.noPlaceholders')}</p>
        ) : (
          <div className="macro-table-wrap">
            <table className="macro-table" data-testid="macro-details-placeholders">
              <thead>
                <tr>
                  <th>{t('macros.details.label')}</th>
                  <th>{t('macros.details.default')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {form.placeholders.map((row) => {
                  const remove = t('macros.details.removePlaceholder', { label: row.label });
                  return (
                    <tr key={row.key} data-testid="macro-details-placeholder" data-key={row.key}>
                      <td>
                        <input
                          data-testid="macro-details-label"
                          aria-label={t('macros.details.label')}
                          value={row.label}
                          maxLength={100}
                          onChange={(e) => {
                            setPlaceholder(row.key, { label: e.target.value });
                          }}
                        />
                      </td>
                      <td>
                        {valueInput(
                          row.key,
                          row.value,
                          t('macros.details.default'),
                          'macro-details-default',
                          (value) => {
                            setPlaceholder(row.key, { value });
                          },
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          aria-label={remove}
                          title={remove}
                          data-testid="macro-details-remove"
                          onClick={() => {
                            change({
                              placeholders: form.placeholders.filter((p) => p.key !== row.key),
                            });
                          }}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {form.placeholders.length === 0 ? null : (
        <div className="macro-section">
          <h3>{t('macros.create.valueSets')}</h3>
          {form.valueSets.length === 0 ? null : (
            <div className="macro-table-wrap">
              <table className="macro-table" data-testid="macro-details-sets">
                <thead>
                  <tr>
                    <th>{t('macros.create.setName')}</th>
                    {form.placeholders.map((p) => (
                      <th key={p.key}>{p.label}</th>
                    ))}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {form.valueSets.map((set, index) => (
                    <tr key={index} data-testid="macro-details-set">
                      <td>
                        <input
                          data-testid="macro-details-set-name"
                          aria-label={t('macros.create.setName')}
                          placeholder={t('macros.create.setNameHint')}
                          value={set.name}
                          maxLength={100}
                          onChange={(e) => {
                            setValueSet(index, { name: e.target.value });
                          }}
                        />
                      </td>
                      {form.placeholders.map((row) => {
                        const source = byKey.get(row.key);
                        // Fehlt ein Wert, gilt die Vorgabe.
                        const value =
                          set.values[row.key] ??
                          (source === undefined
                            ? ''
                            : displayValue(source, source.defaultValue, language));
                        return (
                          <td key={row.key}>
                            {valueInput(
                              row.key,
                              value,
                              row.label,
                              'macro-details-set-value',
                              (next) => {
                                setValueSet(index, {
                                  values: { ...set.values, [row.key]: next },
                                });
                              },
                            )}
                          </td>
                        );
                      })}
                      <td>
                        <button
                          type="button"
                          aria-label={t('macros.create.removeSet')}
                          title={t('macros.create.removeSet')}
                          onClick={() => {
                            change({ valueSets: form.valueSets.filter((_, i) => i !== index) });
                          }}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="row">
            <button
              type="button"
              data-testid="macro-details-set-add"
              onClick={() => {
                change({ valueSets: [...form.valueSets, { name: '', values: {} }] });
              }}
            >
              {t('macros.create.addSet')}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
