import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  addCores,
  applyCableType,
  buildTerminalCableTree,
  createCable,
  createStateDesignationFormatter,
  deleteCable,
  deleteCores,
  moveCores,
  updateCable,
  updateCore,
} from '@ecad/core';
import {
  CableCoreRoles,
  CableLimits,
  type CableCoreRole,
  type ChangeSet,
  type Command,
  type DocumentState,
  type EcadError,
  type EcadResult,
  type EntityId,
  type NewOwnerDeviceInput,
} from '@ecad/core/contracts';
import { OwnerArticles } from '../articles/OwnerArticles';
import { pageLabelMap } from '../flows/pageLabels';
import { formatCrossSection, isWireColor, parseCrossSection } from '../panels/wireValues';
import { Modal } from '../ui/Modal';
import { CommitInput } from './CommitInput';
import { cableTypeChoices, newCore, resolveCableTypeChoice, stepCores } from './cableWindowLogic';

export interface CableWindowProps {
  readonly state: DocumentState;
  readonly language: 'de' | 'en';
  /** Ein Befehl = ein Undo-Schritt (Ergebnis mit ChangeSet für neue IDs). */
  readonly executeResult: (command: Command) => EcadResult<ChangeSet>;
  readonly describe: (error: EcadError) => string;
  readonly newDevice: NewOwnerDeviceInput;
  readonly initialCableId?: EntityId | null | undefined;
  readonly onReveal: (pageId: EntityId, objectId: EntityId) => void;
  readonly onClose: () => void;
}

/** Länge in m (Modell 1/100 mm) mit Dezimaltrennzeichen der Sprache. */
function formatLength(value: number | null, language: 'de' | 'en'): string {
  if (value === null) return '';
  const text = String(value / 100_000);
  return language === 'de' ? text.replace('.', ',') : text;
}

function parseLength(text: string): number | null | undefined {
  const cleaned = text.trim().replace(/\s*m$/u, '').replace(',', '.');
  if (cleaned === '') return null;
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return undefined;
  const value = Math.round(Number(cleaned) * 100_000);
  return value > 0 && value <= CableLimits.maxLength ? value : undefined;
}

/** Fenster „Kabel“: Kabel links, Adern des gewählten Kabels rechts (Bezeichnung, Farbe, Querschnitt, Rolle). */
export function CableWindow(props: CableWindowProps) {
  const { state, describe, language } = props;
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const [cableId, setCableId] = useState<EntityId | null>(props.initialCableId ?? null);
  const [selected, setSelected] = useState<readonly EntityId[]>([]);
  const [newType, setNewType] = useState('');
  const [applyType, setApplyType] = useState('');

  const tree = useMemo(() => {
    const labels = pageLabelMap(state);
    return buildTerminalCableTree(state, {
      filter: '',
      formatDesignation: createStateDesignationFormatter(state),
      formatPageLabel: (pageId) => labels.get(pageId) ?? '',
      decimalSeparator: language === 'de' ? ',' : '.',
    });
  }, [state, language]);
  const choices = useMemo(() => cableTypeChoices(state), [state]);
  const current =
    tree.cables.find((c) => c.cableId === cableId) ??
    (cableId === null ? tree.cables[0] : undefined);
  const cable = current === undefined ? undefined : state.cables.get(current.cableId);
  const order = current?.cores.map((c) => c.coreId) ?? [];
  const live = selected.filter((id) => order.includes(id));
  const cores = order.map((id) => state.cableCores.get(id)).filter((c) => c !== undefined);

  const run = (command: Command): EcadResult<ChangeSet> => {
    const result = props.executeResult(command);
    setError(result.ok ? null : describe(result.error));
    return result;
  };
  const typeValue = (value: string): EntityId | null | undefined => {
    const resolved = resolveCableTypeChoice(value, run);
    return resolved.ok ? resolved.cableTypeId : undefined;
  };

  return (
    <Modal
      title={t('cables.title')}
      testId="cable-window"
      onClose={props.onClose}
      error={error}
      wide
    >
      <div className="split-window">
        <div className="split-list">
          <ul>
            {tree.cables.map((c) => (
              <li key={c.cableId}>
                <button
                  type="button"
                  data-testid="cable-item"
                  data-label={c.label}
                  className={c.cableId === current?.cableId ? 'selected' : undefined}
                  onClick={() => {
                    setCableId(c.cableId);
                    setSelected([]);
                  }}
                >
                  {c.label} <span className="hint">{c.summary}</span>
                </button>
              </li>
            ))}
          </ul>
          {tree.cables.length === 0 ? <p className="hint">{t('cables.empty')}</p> : null}
          <select
            data-testid="cable-new-type"
            aria-label={t('cables.type')}
            value={newType}
            onChange={(e) => {
              setNewType(e.target.value);
            }}
          >
            <option value="">{t('cables.noType')}</option>
            {choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.preset ? t('cables.presetOption', { name: c.label }) : c.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            data-testid="cable-new"
            onClick={() => {
              const typeId = typeValue(newType);
              if (typeId === undefined) return;
              const result = run(createCable({ device: props.newDevice, cableTypeId: typeId }));
              if (result.ok) setCableId(null);
            }}
          >
            {t('cables.new')}
          </button>
          <button
            type="button"
            data-testid="cable-delete"
            disabled={current === undefined}
            onClick={() => {
              if (
                current !== undefined &&
                run(deleteCable(current.cableId, { keepDevice: false })).ok
              ) {
                setCableId(null);
              }
            }}
          >
            {t('cables.delete')}
          </button>
        </div>
        <div className="split-detail">
          {current === undefined || cable === undefined ? (
            <p className="hint">{t('cables.choose')}</p>
          ) : (
            <>
              <p data-testid="cable-heading">
                <strong>{current.label}</strong> {current.typeName} {current.summary}
              </p>
              <div className="row wrap">
                <select
                  data-testid="cable-apply-type"
                  aria-label={t('cables.type')}
                  value={applyType}
                  onChange={(e) => {
                    setApplyType(e.target.value);
                  }}
                >
                  <option value="">{t('cables.chooseType')}</option>
                  {choices.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.preset ? t('cables.presetOption', { name: c.label }) : c.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="cable-apply-type-button"
                  disabled={applyType === ''}
                  onClick={() => {
                    const typeId = typeValue(applyType);
                    if (typeId === undefined || typeId === null) return;
                    run(applyCableType(cable.id, typeId));
                  }}
                >
                  {t('cables.applyType')}
                </button>
                <label>
                  {t('cables.length')}{' '}
                  <CommitInput
                    testId="cable-length"
                    label={t('cables.length')}
                    inputMode="decimal"
                    value={formatLength(cable.length, language)}
                    onCommit={(text) => {
                      const length = parseLength(text);
                      if (length === undefined) setError(t('cables.invalidLength'));
                      else run(updateCable(cable.id, { length }));
                    }}
                  />
                </label>
              </div>
              <table className="strip-table" data-testid="cable-cores">
                <thead>
                  <tr>
                    <th>{t('cables.column.designation')}</th>
                    <th>{t('cables.column.color')}</th>
                    <th>{t('cables.column.crossSection')}</th>
                    <th>{t('cables.column.role')}</th>
                    <th>{t('cables.column.targets')}</th>
                  </tr>
                </thead>
                <tbody>
                  {current.cores.map((node) => {
                    const core = state.cableCores.get(node.coreId);
                    if (core === undefined) return null;
                    const isSelected = live.includes(core.id);
                    return (
                      <tr
                        key={core.id}
                        data-testid="cable-core-row"
                        data-designation={core.designation}
                        aria-selected={isSelected}
                        className={isSelected ? 'selected' : undefined}
                        onClick={(event) => {
                          if (event.target instanceof HTMLInputElement) return;
                          if (event.target instanceof HTMLSelectElement) return;
                          const ctrl = event.ctrlKey || event.metaKey;
                          setSelected(
                            ctrl
                              ? isSelected
                                ? live.filter((id) => id !== core.id)
                                : [...live, core.id]
                              : [core.id],
                          );
                        }}
                      >
                        <td>
                          <CommitInput
                            testId="core-designation"
                            label={t('cables.column.designation')}
                            value={core.designation}
                            maxLength={CableLimits.coreDesignationMaxLength}
                            onCommit={(text) => {
                              run(updateCore(core.id, { designation: text.trim() }));
                            }}
                          />
                        </td>
                        <td>
                          <CommitInput
                            testId="core-color"
                            label={t('cables.column.color')}
                            value={core.color ?? ''}
                            onCommit={(text) => {
                              const color = text.trim().toUpperCase();
                              if (color !== '' && !isWireColor(color)) {
                                setError(t('cables.invalidColor'));
                              } else {
                                run(updateCore(core.id, { color: color === '' ? null : color }));
                              }
                            }}
                          />
                        </td>
                        <td>
                          <CommitInput
                            testId="core-cross-section"
                            label={t('cables.column.crossSection')}
                            value={
                              core.crossSection === null
                                ? ''
                                : formatCrossSection(core.crossSection, language)
                            }
                            onCommit={(text) => {
                              const value = parseCrossSection(text);
                              if (value === undefined) setError(t('cables.invalidCrossSection'));
                              else run(updateCore(core.id, { crossSection: value }));
                            }}
                          />
                        </td>
                        <td>
                          <select
                            data-testid="core-role"
                            aria-label={t('cables.column.role')}
                            value={core.role}
                            onChange={(e) => {
                              run(updateCore(core.id, { role: e.target.value as CableCoreRole }));
                            }}
                          >
                            {CableCoreRoles.map((r) => (
                              <option key={r} value={r}>
                                {t(`cables.role.${r}`)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td data-testid="core-targets">
                          {node.reserve ? (
                            <span className="hint">{t('cables.reserve')}</span>
                          ) : (
                            node.targets.join(', ')
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="row wrap">
                <button
                  type="button"
                  data-testid="core-up"
                  disabled={live.length === 0}
                  onClick={() => {
                    const step = stepCores(order, live, -1);
                    if (step !== null) run(moveCores(cable.id, step.coreIds, step.beforeCoreId));
                  }}
                >
                  {t('strips.up')}
                </button>
                <button
                  type="button"
                  data-testid="core-down"
                  disabled={live.length === 0}
                  onClick={() => {
                    const step = stepCores(order, live, 1);
                    if (step !== null) run(moveCores(cable.id, step.coreIds, step.beforeCoreId));
                  }}
                >
                  {t('strips.down')}
                </button>
                <button
                  type="button"
                  data-testid="core-add"
                  onClick={() => {
                    run(addCores(cable.id, [newCore(cores)], null));
                  }}
                >
                  {t('cables.addCore')}
                </button>
                <button
                  type="button"
                  data-testid="core-delete"
                  disabled={live.length === 0}
                  onClick={() => {
                    if (run(deleteCores(live)).ok) setSelected([]);
                  }}
                >
                  {t('cables.deleteCores')}
                </button>
                {current.definitionIds.map((id) => {
                  const object = state.pageObjects.get(id);
                  if (object === undefined) return null;
                  return (
                    <button
                      type="button"
                      key={id}
                      className="link"
                      data-testid="cable-reveal"
                      onClick={() => {
                        props.onReveal(object.pageId, id);
                      }}
                    >
                      {t('cables.revealDefinition')}
                    </button>
                  );
                })}
              </div>
              <OwnerArticles
                state={state}
                owner={{ kind: 'device', id: cable.deviceId }}
                label={t('articles.assign.ofCable', { name: current.label })}
                execute={run}
                onInvalid={setError}
              />
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
