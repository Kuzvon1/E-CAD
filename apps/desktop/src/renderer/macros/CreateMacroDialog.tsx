import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  DocumentState,
  EcadError,
  EcadExtensionApi,
  EntityId,
  Language,
  MacroNotice,
  MacroSummary,
  ProjectInfo,
} from '@ecad/core/contracts';
import { createStateDesignationFormatter } from '@ecad/core';
import { formatCrossSection, parseCrossSection, WireColorChoices } from '../panels/wireValues';
import { Field, Modal } from '../ui/Modal';
import { MacroPreviewSvg } from './MacroPreviewSvg';
import { drawMacro } from './macroPreview';
import { useMacroImages } from './useMacroImages';
import {
  buildMacro,
  buildQuestions,
  cleanCategory,
  collectCandidates,
  draftContent,
  questionKey,
  type Candidate,
  type ChosenCandidate,
  type Question,
} from './macroModel';
import './macros.css';

export interface CreateMacroDialogProps {
  readonly state: DocumentState;
  readonly objectIds: readonly EntityId[];
  readonly projectInfo: ProjectInfo;
  readonly language: Language;
  readonly api: Pick<EcadExtensionApi, 'listMacros' | 'saveMacro'>;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
  readonly onSaved: (name: string) => void;
}

interface Row {
  readonly checked: boolean;
  readonly label: string;
  readonly part: string;
}

interface SetDraft {
  readonly name: string;
  readonly values: Readonly<Record<string, string>>;
}

/** Auswahl als Makro speichern: Name, Ordner, abzufragende Werte und Wertesätze. */
export function CreateMacroDialog(props: CreateMacroDialogProps) {
  const { state, objectIds, language, api } = props;
  const { t } = useTranslation();
  const images = useMacroImages(state, objectIds, props.describe);
  const base = useMemo(
    () => draftContent(state, objectIds, images.assets ?? []),
    [state, objectIds, images.assets],
  );
  const candidates = useMemo(
    () => (base.ok ? collectCandidates(base.value.macro.content) : []),
    [base],
  );
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [rows, setRows] = useState<Readonly<Record<string, Row>>>({});
  const [sets, setSets] = useState<readonly SetDraft[]>([]);
  const [existing, setExisting] = useState<readonly MacroSummary[]>([]);
  const [replaceId, setReplaceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void api.listMacros(undefined).then((result) => {
      if (live && result.ok) setExisting(result.value.macros);
    });
    return () => {
      live = false;
    };
  }, [api]);

  const preview = useMemo(() => {
    if (!base.ok) return null;
    const drawn = drawMacro(
      base.value.macro,
      {},
      { projectInfo: props.projectInfo, translate: (key) => t(key), language },
    );
    return drawn.ok ? drawn.value : null;
  }, [base, props.projectInfo, language, t]);

  const formatValue = (candidate: Candidate, value: string): string => {
    if (candidate.kind === 'crossSection') return formatCrossSection(Number(value), language);
    if (candidate.kind === 'article') {
      const article = state.articles.get(value);
      return article === undefined ? '' : `${article.manufacturer} ${article.orderNumber}`;
    }
    return value;
  };

  /** Kennzeichen der Kopie können nummeriert worden sein; für die Anzeige zählt das Projekt. */
  const deviceLabel = useMemo(() => {
    const format = createStateDesignationFormatter(state);
    return (candidate: Candidate): string => {
      const source = candidate.source;
      const id =
        source.type === 'description' || source.type === 'property'
          ? source.deviceId
          : source.type === 'article'
            ? state.articleAssignments.get(source.assignmentId)?.owner.id
            : undefined;
      const device = id === undefined ? undefined : state.devices.get(id);
      return device === undefined ? candidate.device : format(device);
    };
  }, [state]);

  const fieldName = (candidate: Candidate): string => {
    const source = candidate.source;
    const device = deviceLabel(candidate);
    switch (source.type) {
      case 'property':
        return t('macros.field.property', {
          device,
          name: t(`deviceProperties.${source.key}`, { defaultValue: source.key }),
        }).trim();
      case 'crossSection':
      case 'color':
        return t(`macros.field.${source.type}`, {
          value: formatValue(candidate, candidate.value),
        });
      default:
        return t(`macros.field.${source.type}`, { device }).trim();
    }
  };

  const defaultLabels = useMemo(() => {
    const used = new Map<string, number>();
    const out = new Map<string, string>();
    for (const candidate of candidates) {
      const stem = fieldName(candidate);
      const n = (used.get(stem) ?? 0) + 1;
      used.set(stem, n);
      out.set(candidate.id, n === 1 ? stem : `${stem} (${String(n)})`);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Beschriftungen nur bei neuer Auswahl
  }, [candidates, language]);

  const rowOf = (candidate: Candidate): Row =>
    rows[candidate.id] ?? {
      checked: false,
      label: defaultLabels.get(candidate.id) ?? '',
      part: candidate.value,
    };
  const setRow = (candidate: Candidate, patch: Partial<Row>): void => {
    setRows((current) => ({ ...current, [candidate.id]: { ...rowOf(candidate), ...patch } }));
  };

  const chosen: ChosenCandidate[] = candidates.flatMap((candidate) => {
    const row = rowOf(candidate);
    return row.checked ? [{ candidate, label: row.label, part: row.part }] : [];
  });
  const questions = buildQuestions(chosen);

  const displayDefault = (q: Question): string =>
    q.kind === 'crossSection'
      ? String(Number(q.defaultValue) / 1000).replace('.', language === 'de' ? ',' : '.')
      : q.defaultValue;

  const setSetValue = (index: number, key: string, value: string): void => {
    setSets((current) =>
      current.map((s, i) => (i === index ? { ...s, values: { ...s.values, [key]: value } } : s)),
    );
  };

  const submit = async (): Promise<void> => {
    if (!base.ok || busy || images.assets === null) return;
    if (name.trim() === '') {
      setError(t('macros.create.nameMissing'));
      return;
    }
    for (const c of chosen) {
      if (c.label.trim() === '') {
        setError(t('macros.create.labelMissing'));
        return;
      }
      if (c.candidate.kind === 'text' && (c.part === '' || !c.candidate.value.includes(c.part))) {
        setError(t('macros.create.partMissing', { name: c.label }));
        return;
      }
    }
    if (sets.some((s) => s.name.trim() === '')) {
      setError(t('macros.create.setNameMissing'));
      return;
    }
    const valueSets: SetDraft[] = [];
    for (const set of sets) {
      const values: Record<string, string> = {};
      for (const q of questions) {
        const key = questionKey(q);
        const raw = set.values[key];
        if (raw === undefined) {
          values[key] = q.defaultValue;
        } else if (q.kind === 'crossSection') {
          const parsed = parseCrossSection(raw);
          if (parsed === undefined) {
            setError(t('macros.badCrossSection', { name: q.label }));
            return;
          }
          values[key] = parsed === null ? '' : String(parsed);
        } else {
          values[key] = raw;
        }
      }
      valueSets.push({ name: set.name, values });
    }
    const folder = cleanCategory(category);
    const same = existing.find(
      (m) => m.name.toLowerCase() === name.trim().toLowerCase() && m.category === folder,
    );
    if (same !== undefined && replaceId !== same.id) {
      setReplaceId(same.id);
      setError(t('macros.create.exists', { name: same.name }));
      return;
    }
    const built = buildMacro(
      state,
      objectIds,
      {
        id: same?.id ?? crypto.randomUUID(),
        name,
        category: folder,
        description,
        chosen,
        valueSets,
      },
      images.assets,
    );
    if (!built.ok) {
      setError(props.describe(built.error));
      return;
    }
    setBusy(true);
    const saved = await api.saveMacro({ macro: built.value.macro });
    setBusy(false);
    if (!saved.ok) {
      setError(props.describe(saved.error));
      return;
    }
    props.onSaved(built.value.macro.name);
  };

  const noticeText = (notice: MacroNotice): string => {
    if (notice.code === 'devicePartial') {
      const device = state.devices.get(notice.deviceId);
      return t('macros.notice.devicePartial', {
        device: device === undefined ? '' : createStateDesignationFormatter(state)(device),
      });
    }
    return t(`macros.notice.${notice.code}`);
  };
  const notices = base.ok
    ? [...new Set(base.value.notices.map(noticeText))]
    : ([] as readonly string[]);
  const categories = [...new Set(existing.map((m) => m.category).filter((c) => c !== ''))].sort();

  return (
    <Modal
      title={t('macros.create.title')}
      testId="macro-create"
      wide
      onClose={props.onClose}
      onSubmit={base.ok ? () => void submit() : undefined}
      submitLabel={t('macros.create.submit')}
      submitDisabled={busy || images.assets === null}
      error={
        images.error ?? (images.assets === null || base.ok ? error : props.describe(base.error))
      }
    >
      <div className="macro-head">
        <div>
          <Field label={t('macros.name')}>
            <input
              data-testid="macro-name"
              autoFocus
              value={name}
              maxLength={100}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          </Field>
          <Field label={t('macros.create.category')}>
            <input
              data-testid="macro-category"
              list="macro-categories"
              placeholder={t('macros.create.categoryHint')}
              value={category}
              maxLength={100}
              onChange={(e) => {
                setCategory(e.target.value);
              }}
            />
          </Field>
          <datalist id="macro-categories">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <Field label={t('macros.create.description')}>
            <textarea
              data-testid="macro-description"
              rows={3}
              value={description}
              maxLength={1000}
              onChange={(e) => {
                setDescription(e.target.value);
              }}
            />
          </Field>
          {notices.map((text) => (
            <p key={text} className="hint" data-testid="macro-notice">
              {text}
            </p>
          ))}
        </div>
        <div>
          <MacroPreviewSvg
            drawing={preview}
            label={t('macros.preview')}
            images={base.ok ? base.value.macro.content.images : undefined}
          />
        </div>
      </div>
      {candidates.length === 0 ? null : (
        <div className="macro-section">
          <h3>{t('macros.create.questions')}</h3>
          <p className="hint">{t('macros.create.questionsHint')}</p>
          <div className="macro-table-wrap">
            <table className="macro-table" data-testid="macro-candidates">
              <thead>
                <tr>
                  <th />
                  <th>{t('macros.create.place')}</th>
                  <th>{t('macros.create.current')}</th>
                  <th>{t('macros.create.questionName')}</th>
                  <th>{t('macros.create.part')}</th>
                </tr>
              </thead>
              <tbody>
                {candidates.map((candidate) => {
                  const row = rowOf(candidate);
                  const place = fieldName(candidate);
                  return (
                    <tr key={candidate.id} data-testid="macro-candidate" data-place={place}>
                      <td>
                        <input
                          type="checkbox"
                          data-testid="macro-candidate-check"
                          aria-label={place}
                          checked={row.checked}
                          onChange={(e) => {
                            setRow(candidate, { checked: e.target.checked });
                          }}
                        />
                      </td>
                      <td>
                        {place}
                        {candidate.count > 1
                          ? ` (${t('macros.create.wires', { count: candidate.count })})`
                          : ''}
                      </td>
                      <td>{formatValue(candidate, candidate.value)}</td>
                      <td>
                        <input
                          data-testid="macro-candidate-label"
                          disabled={!row.checked}
                          value={row.label}
                          maxLength={100}
                          onChange={(e) => {
                            setRow(candidate, { label: e.target.value });
                          }}
                        />
                      </td>
                      <td>
                        {candidate.kind === 'text' ? (
                          <input
                            data-testid="macro-candidate-part"
                            disabled={!row.checked}
                            value={row.part}
                            maxLength={500}
                            onChange={(e) => {
                              setRow(candidate, { part: e.target.value });
                            }}
                          />
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {questions.length === 0 ? null : (
        <div className="macro-section">
          <h3>{t('macros.create.valueSets')}</h3>
          <p className="hint">{t('macros.create.valueSetsHint')}</p>
          {sets.length === 0 ? null : (
            <div className="macro-table-wrap">
              <table className="macro-table" data-testid="macro-sets">
                <thead>
                  <tr>
                    <th>{t('macros.create.setName')}</th>
                    {questions.map((q) => (
                      <th key={questionKey(q)}>{q.label}</th>
                    ))}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {sets.map((set, index) => (
                    <tr key={index} data-testid="macro-set">
                      <td>
                        <input
                          data-testid="macro-set-name"
                          placeholder={t('macros.create.setNameHint')}
                          value={set.name}
                          maxLength={100}
                          onChange={(e) => {
                            const value = e.target.value;
                            setSets((current) =>
                              current.map((s, i) => (i === index ? { ...s, name: value } : s)),
                            );
                          }}
                        />
                      </td>
                      {questions.map((q) => {
                        const key = questionKey(q);
                        const value = set.values[key] ?? displayDefault(q);
                        const change = (next: string): void => {
                          setSetValue(index, key, next);
                        };
                        return (
                          <td key={key}>
                            {q.kind === 'color' || q.kind === 'article' ? (
                              <select
                                data-testid="macro-set-value"
                                aria-label={q.label}
                                value={value}
                                onChange={(e) => {
                                  change(e.target.value);
                                }}
                              >
                                {q.kind === 'color'
                                  ? ['', ...WireColorChoices].map((c) => (
                                      <option key={c} value={c}>
                                        {c === '' ? t('inspector.option.notSet') : c}
                                      </option>
                                    ))
                                  : [...state.articles.values()].map((a) => (
                                      <option key={a.id} value={a.id}>
                                        {a.manufacturer} {a.orderNumber}
                                      </option>
                                    ))}
                              </select>
                            ) : (
                              <input
                                data-testid="macro-set-value"
                                aria-label={q.label}
                                value={value}
                                maxLength={500}
                                onChange={(e) => {
                                  change(e.target.value);
                                }}
                              />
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
                            setSets((current) => current.filter((_, i) => i !== index));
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
              data-testid="macro-set-add"
              onClick={() => {
                setSets((current) => [...current, { name: '', values: {} }]);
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
