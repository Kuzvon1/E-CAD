import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createStateDesignationFormatter, findMacroPageProblem, planMacroInsert } from '@ecad/core';
import { builtinLibraries } from '@ecad/symbols';
import { fromEmbeddedImages } from '@ecad/core';
import type {
  DocumentState,
  EcadError,
  EcadExtensionApi,
  EntityId,
  Language,
  Macro,
  MacroInsertPlan,
  MacroLibraryListing,
  MacroPlaceholder,
  MacroSummary,
  PageDiscipline,
  ProjectInfo,
} from '@ecad/core/contracts';
import { formatCrossSection, parseCrossSection, WireColorChoices } from '../panels/wireValues';
import { requestOutput } from '../output/outputHost';
import { Field, Modal } from '../ui/Modal';
import { MacroDetailsDialog } from './MacroDetailsDialog';
import { MacroPreviewSvg } from './MacroPreviewSvg';
import { targetChoices } from './macroModel';
import { drawMacro, type MacroDrawing } from './macroPreview';
import './macros.css';

/** Was nach dem Fenster am Cursor hängt. */
export interface MacroPlacementChoice {
  readonly macro: Macro;
  readonly values: Readonly<Record<string, string>>;
  readonly deviceTargets: Readonly<Record<EntityId, EntityId>>;
  readonly plcTargets: Readonly<Record<EntityId, EntityId>>;
}

export interface MacroLibraryDialogProps {
  readonly state: DocumentState;
  readonly pageId: EntityId;
  readonly discipline: PageDiscipline;
  readonly projectInfo: ProjectInfo;
  readonly language: Language;
  readonly api: EcadExtensionApi;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
  readonly onPlace: (choice: MacroPlacementChoice) => void;
}

const AllFolders = '*';

const inputValue = (p: MacroPlaceholder, value: string, language: Language): string =>
  p.kind === 'crossSection' && value !== ''
    ? String(Number(value) / 1000).replace('.', language === 'de' ? ',' : '.')
    : value;

/** Makrobibliothek: auswählen, Werte angeben, ansehen was entsteht, platzieren. */
export function MacroLibraryDialog(props: MacroLibraryDialogProps) {
  const { state, language, api, discipline } = props;
  const { t } = useTranslation();
  const [listing, setListing] = useState<MacroLibraryListing | null>(null);
  const [query, setQuery] = useState('');
  const [folder, setFolder] = useState(AllFolders);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [macro, setMacro] = useState<Macro | null>(null);
  const [step, setStep] = useState<'choose' | 'values' | 'details'>('choose');
  const [setName, setSetName] = useState('');
  /** Eingaben, wie sie in den Feldern stehen. */
  const [inputs, setInputs] = useState<Readonly<Record<string, string>>>({});
  const [deviceTargets, setDeviceTargets] = useState<Readonly<Record<string, string>>>({});
  const [plcTargets, setPlcTargets] = useState<Readonly<Record<string, string>>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const describe = props.describe;
  const reload = useCallback(async (): Promise<void> => {
    const result = await api.listMacros(undefined);
    if (result.ok) setListing(result.value);
    else setError(describe(result.error));
  }, [api, describe]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Liste beim Öffnen laden
    void reload();
  }, [reload]);

  useEffect(() => {
    if (selectedId === null) return;
    let live = true;
    void api.getMacro({ id: selectedId }).then((result) => {
      if (!live) return;
      if (result.ok) setMacro(result.value);
      else setError(describe(result.error));
    });
    return () => {
      live = false;
    };
  }, [api, describe, selectedId, listing]);

  const current = macro?.id === selectedId ? macro : null;
  const problem = current === null ? null : findMacroPageProblem(current, discipline);
  const problemText =
    problem === null
      ? null
      : t('macros.library.unfit', {
          kind: t(`macros.discipline.${current?.discipline ?? discipline}`),
        });

  const folders = useMemo(
    () => [...new Set((listing?.macros ?? []).map((m) => m.category))].sort(),
    [listing],
  );
  const entries = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (listing?.macros ?? [])
      .filter((m) => folder === AllFolders || m.category === folder)
      .filter((m) => {
        const text = [m.name, m.description, m.category, ...m.keywords].join(' ').toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .sort(
        (a, b) =>
          Number(a.discipline !== discipline) - Number(b.discipline !== discipline) ||
          a.name.localeCompare(b.name, language),
      );
  }, [listing, folder, query, discipline, language]);

  /** Werte im Speicherformat; `null` = eine Eingabe ist unlesbar. */
  const values = useMemo(() => {
    if (current === null) return null;
    const out: Record<string, string> = {};
    for (const p of current.placeholders) {
      const raw = inputs[p.key] ?? inputValue(p, p.defaultValue, language);
      if (p.kind === 'crossSection') {
        const parsed = parseCrossSection(raw);
        if (parsed === undefined) return null;
        out[p.key] = parsed === null ? '' : String(parsed);
      } else {
        out[p.key] = raw;
      }
    }
    return out;
  }, [current, inputs, language]);

  const drawing = useMemo<MacroDrawing | null>(() => {
    if (current === null || values === null) return null;
    const drawn = drawMacro(current, values, {
      projectInfo: props.projectInfo,
      translate: (key) => t(key),
      language,
    });
    return drawn.ok ? drawn.value : null;
  }, [current, values, props.projectInfo, language, t]);

  const options = useMemo(
    () =>
      current === null || values === null
        ? null
        : {
            targetPageId: props.pageId,
            position: current.content.anchor,
            values,
            deviceTargets: Object.fromEntries(
              Object.entries(deviceTargets).filter(([, v]) => v !== ''),
            ),
            plcTargets: Object.fromEntries(Object.entries(plcTargets).filter(([, v]) => v !== '')),
            builtinLibraries,
          },
    [current, values, props.pageId, deviceTargets, plcTargets],
  );
  const plan = useMemo(
    () =>
      step !== 'values' || current === null || options === null
        ? null
        : planMacroInsert(state, current, options),
    [step, state, current, options],
  );
  // Ohne Ziele: Liste der Betriebsmittel des Makros (auch wenn die gewählten Ziele nicht passen).
  const basePlan = useMemo(
    () =>
      step !== 'values' || current === null || options === null
        ? null
        : planMacroInsert(state, current, { ...options, deviceTargets: {}, plcTargets: {} }),
    [step, state, current, options],
  );
  const sources: MacroInsertPlan['devices'] = basePlan?.ok === true ? basePlan.value.devices : [];

  const format = useMemo(() => createStateDesignationFormatter(state), [state]);
  const moduleChoices = [...state.plcModules.values()].map((m) => {
    const device = state.devices.get(m.deviceId);
    return { id: m.id, label: device === undefined ? m.id : format(device) };
  });

  const select = (summary: MacroSummary): void => {
    setSelectedId(summary.id);
    setSetName('');
    setInputs({});
    setDeviceTargets({});
    setPlcTargets({});
    setConfirmDelete(false);
    setError(null);
    setInfo(null);
  };

  const chooseSet = (name: string): void => {
    setSetName(name);
    if (current === null) return;
    const set = current.valueSets.find((s) => s.name === name);
    setInputs(
      Object.fromEntries(
        current.placeholders.map((p) => [
          p.key,
          inputValue(p, set?.values[p.key] ?? p.defaultValue, language),
        ]),
      ),
    );
  };

  const toValues = (): void => {
    if (current === null || problem !== null) return;
    setStep('values');
    const first = current.valueSets[0];
    if (first !== undefined && setName === '') chooseSet(first.name);
  };

  const place = async (): Promise<void> => {
    if (current === null || options === null || plan?.ok !== true) return;
    // M15: Die Bilder des Makros müssen im Projekt liegen, bevor ein Befehl auf sie verweist.
    const images = current.content.images ?? [];
    if (images.length > 0) {
      const adopted = await window.ecad.images.adoptImages({
        images: fromEmbeddedImages(images),
      });
      if (!adopted.ok) {
        setError(describe(adopted.error));
        return;
      }
    }
    props.onPlace({
      macro: current,
      values: options.values,
      deviceTargets: options.deviceTargets,
      plcTargets: options.plcTargets,
    });
  };

  const importMacros = async (): Promise<void> => {
    setError(null);
    setInfo(null);
    const result = await api.importMacros(undefined);
    if (!result.ok) {
      if (result.error.code !== 'CANCELLED') setError(describe(result.error));
      return;
    }
    const lines = [
      t('macros.library.imported', { count: new Set(result.value.importedIds).size }),
      ...result.value.skipped.map(
        (s) =>
          `${s.fileName}: ${describe({
            code: 'VALIDATION_FAILED',
            messageKey: 'errors.VALIDATION_FAILED',
            params: { reason: s.reason },
          })}`,
      ),
      ...(result.value.strippedFields ? [t('macros.library.stripped')] : []),
    ];
    setInfo(lines.join(' '));
    await reload();
  };

  const exportMacro = async (): Promise<void> => {
    if (current === null) return;
    setError(null);
    const result = await api.exportMacro({ id: current.id });
    if (result.ok) setInfo(t('macros.library.exported', { name: current.name }));
    else if (result.error.code !== 'CANCELLED') setError(describe(result.error));
  };

  const deleteMacro = async (): Promise<void> => {
    if (current === null) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setConfirmDelete(false);
    const result = await api.deleteMacro({ id: current.id });
    if (!result.ok) {
      setError(describe(result.error));
      return;
    }
    setSelectedId(null);
    await reload();
  };

  const planError = plan !== null && !plan.ok ? describe(plan.error) : null;

  if (step === 'details' && current !== null) {
    return (
      <MacroDetailsDialog
        macro={current}
        categories={folders.filter((f) => f !== '')}
        language={language}
        api={api}
        describe={describe}
        onClose={() => {
          setStep('choose');
        }}
        onSaved={(saved) => {
          setStep('choose');
          setSelectedId(saved.id);
          setMacro(saved);
          setFolder(AllFolders);
          setSetName('');
          setInputs({});
          setInfo(t('macros.details.saved', { name: saved.name }));
          void reload();
        }}
      />
    );
  }

  if (step === 'values' && current !== null) {
    return (
      <Modal
        title={t('macros.insert.title', { name: current.name })}
        testId="macro-library"
        wide
        onClose={props.onClose}
        onSubmit={() => void place()}
        submitLabel={t('macros.insert.submit')}
        submitDisabled={plan?.ok !== true}
        error={values === null ? t('macros.insert.badValue') : (planError ?? error)}
      >
        <div className="row">
          <button
            type="button"
            data-testid="macro-back"
            onClick={() => {
              setStep('choose');
            }}
          >
            {t('macros.insert.back')}
          </button>
        </div>
        <div className="macro-head">
          <div>
            {current.valueSets.length === 0 ? null : (
              <Field label={t('macros.insert.valueSet')}>
                <select
                  data-testid="macro-value-set"
                  autoFocus
                  value={setName}
                  onChange={(e) => {
                    chooseSet(e.target.value);
                  }}
                >
                  {current.valueSets.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {current.placeholders.map((p) => {
              const value = inputs[p.key] ?? inputValue(p, p.defaultValue, language);
              const change = (next: string): void => {
                setInputs((old) => ({ ...old, [p.key]: next }));
              };
              return (
                <Field key={p.key} label={p.label}>
                  {p.kind === 'color' || p.kind === 'article' ? (
                    <select
                      data-testid={`macro-value-${p.key}`}
                      value={value}
                      onChange={(e) => {
                        change(e.target.value);
                      }}
                    >
                      {p.kind === 'color'
                        ? ['', ...WireColorChoices].map((c) => (
                            <option key={c} value={c}>
                              {c === '' ? t('inspector.option.notSet') : c}
                            </option>
                          ))
                        : (current.content.articles ?? []).map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.manufacturer} {a.orderNumber}
                            </option>
                          ))}
                    </select>
                  ) : (
                    <input
                      data-testid={`macro-value-${p.key}`}
                      value={value}
                      placeholder={
                        p.kind === 'crossSection' ? formatCrossSection(1500, language) : undefined
                      }
                      maxLength={500}
                      onChange={(e) => {
                        change(e.target.value);
                      }}
                    />
                  )}
                </Field>
              );
            })}
            {sources
              .filter((d) => d.kind === 'device' || d.kind === 'plcModule')
              .map((d) => {
                const plc = d.kind === 'plcModule';
                const choices = plc
                  ? moduleChoices
                  : targetChoices(state, current, d.sourceDeviceId, language);
                if (choices.length === 0) return null;
                const map = plc ? plcTargets : deviceTargets;
                const setMap = plc ? setPlcTargets : setDeviceTargets;
                return (
                  <Field
                    key={d.sourceDeviceId}
                    label={t(plc ? 'macros.insert.plcTarget' : 'macros.insert.deviceTarget', {
                      device: `-${d.sourceCode}`,
                    })}
                  >
                    <select
                      data-testid="macro-target"
                      data-source={d.sourceCode}
                      value={map[d.sourceDeviceId] ?? ''}
                      onChange={(e) => {
                        const next = e.target.value;
                        setMap((old) => ({ ...old, [d.sourceDeviceId]: next }));
                      }}
                    >
                      <option value="">
                        {t(plc ? 'macros.insert.noModule' : 'macros.insert.newDevice')}
                      </option>
                      {choices.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                );
              })}
          </div>
          <div>
            <MacroPreviewSvg
              drawing={drawing}
              label={t('macros.preview')}
              images={current.content.images}
            />
            {plan?.ok === true ? <PlanList plan={plan.value} language={language} /> : null}
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={t('macros.library.title')}
      testId="macro-library"
      wide
      onClose={props.onClose}
      onSubmit={toValues}
      submitLabel={t('macros.library.next')}
      submitDisabled={current === null || problem !== null}
      error={error}
    >
      <div className="row">
        <input
          type="search"
          data-testid="macro-search"
          autoFocus
          placeholder={t('macros.library.search')}
          aria-label={t('macros.library.search')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
          }}
        />
        <button type="button" data-testid="macro-import" onClick={() => void importMacros()}>
          {t('macros.library.import')}
        </button>
      </div>
      <div className="macro-browser">
        <ul data-testid="macro-folders">
          {[AllFolders, ...folders].map((f) => (
            <li key={f}>
              <button
                type="button"
                className={`tree-row${f === folder ? ' selected' : ''}`}
                data-testid="macro-folder"
                onClick={() => {
                  setFolder(f);
                }}
              >
                {f === AllFolders
                  ? t('macros.library.all')
                  : f === ''
                    ? t('macros.library.noFolder')
                    : f}
              </button>
            </li>
          ))}
        </ul>
        <ul data-testid="macro-list">
          {listing !== null && entries.length === 0 ? (
            <li className="hint">
              {t(listing.macros.length === 0 ? 'macros.library.empty' : 'macros.library.noHit')}
            </li>
          ) : null}
          {entries.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                className={`tree-row macro-item${m.id === selectedId ? ' selected' : ''}${m.discipline === discipline ? '' : ' unfit'}`}
                data-testid="macro-item"
                data-name={m.name}
                onClick={() => {
                  select(m);
                }}
                onDoubleClick={toValues}
              >
                {m.name}
                {m.discipline === discipline ? null : (
                  <span className="badge">{t(`macros.discipline.${m.discipline}`)}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
        <div className="macro-detail">
          {current === null ? (
            <p className="hint">{t('macros.library.selectHint')}</p>
          ) : (
            <>
              <MacroPreviewSvg
                drawing={drawing}
                label={t('macros.preview')}
                images={current.content.images}
              />
              <strong>{current.name}</strong>
              {current.description === '' ? null : <span>{current.description}</span>}
              {problemText === null ? null : (
                <span className="macro-bad" data-testid="macro-unfit">
                  {problemText}
                </span>
              )}
              <div className="row">
                <button
                  type="button"
                  data-testid="macro-edit-drawing"
                  onClick={() => {
                    props.onClose();
                    requestOutput({ type: 'openMacroWorkshop', macroId: current.id });
                  }}
                >
                  {t('macros.openForEdit')}
                </button>
                <button
                  type="button"
                  data-testid="macro-edit-details"
                  onClick={() => {
                    setError(null);
                    setInfo(null);
                    setStep('details');
                  }}
                >
                  {t('macros.editDetails')}
                </button>
              </div>
              <div className="row">
                <button type="button" data-testid="macro-export" onClick={() => void exportMacro()}>
                  {t('macros.library.export')}
                </button>
                <button type="button" data-testid="macro-delete" onClick={() => void deleteMacro()}>
                  {t(confirmDelete ? 'macros.library.confirmDelete' : 'macros.library.delete')}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      {info === null ? null : (
        <p className="hint" role="status" data-testid="macro-info">
          {info}
        </p>
      )}
      {listing === null || listing.invalidFiles.length === 0 ? null : (
        <p className="hint" data-testid="macro-invalid">
          {t('macros.library.invalidFiles', {
            names: listing.invalidFiles.map((f) => f.fileName).join(', '),
          })}
        </p>
      )}
    </Modal>
  );
}

/** Liste „das entsteht beim Platzieren“. */
export function PlanList({
  plan,
  language,
}: {
  readonly plan: MacroInsertPlan;
  readonly language: Language;
}) {
  const { t } = useTranslation();
  // Gleicher Name, andere Art (z. B. N im Projekt als PE): steht über allem anderen.
  const warnings = plan.potentials.flatMap((p) =>
    p.typeConflict === undefined
      ? []
      : [
          {
            key: p.name,
            text: t('macros.plan.typeConflict', {
              name: p.name,
              existing: t(`potentials.type.${p.typeConflict.existing}`),
              inserted: t(`potentials.type.${p.typeConflict.inserted}`),
            }),
          },
        ],
  );
  const symbols = plan.ownSymbols.map((s) => ({
    key: `s:${s.libraryId}:${s.key}`,
    text: t(`macros.plan.ownSymbol.${s.reason}`, { name: s.name[language] }),
  }));
  const devices = plan.devices.map((d) => ({
    key: d.sourceDeviceId,
    // Bleibt das Kennzeichen, steht es nur einmal da.
    text:
      d.action === 'new' && d.designation === `-${d.sourceCode}`
        ? d.designation
        : t(`macros.plan.${d.action}`, {
            source: `-${d.sourceCode}`,
            designation: d.designation,
          }),
  }));
  const links = [
    ...plan.continuations
      .filter((c) => c.action !== 'new')
      .map((c) => ({
        key: `c:${c.name}`,
        text: t(`macros.plan.${c.action}`, { name: c.name, inserted: c.insertedName }),
      })),
    ...plan.potentials
      .filter((p) => p.action === 'existing')
      .map((p) => ({ key: `p:${p.name}`, text: t('macros.plan.potential', { name: p.name }) })),
    ...(plan.articleConflicts.length === 0
      ? []
      : [{ key: 'articles', text: t('macros.plan.articles') }]),
  ];
  return (
    <div data-testid="macro-plan">
      <strong>{t('macros.plan.title')}</strong>
      {warnings.map((line) => (
        <p key={line.key} className="macro-bad" role="alert" data-testid="macro-plan-warning">
          {line.text}
        </p>
      ))}
      <ul className="macro-plan">
        {[...devices, ...links, ...symbols].map((line) => (
          <li key={line.key}>{line.text}</li>
        ))}
      </ul>
    </div>
  );
}
