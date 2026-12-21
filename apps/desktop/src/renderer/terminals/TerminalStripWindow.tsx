import { useMemo, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  addEntries,
  buildTerminalCableTree,
  createBridge,
  createStateDesignationFormatter,
  createStrip,
  deleteBridge,
  deleteEntries,
  deleteStrip,
  insertMissingAccessories,
  moveEntries,
  naturalCompareDesignation,
  proposeStripEntryName,
  renumberEntries,
  sortEntriesByName,
  updateEntry,
} from '@ecad/core';
import {
  StripKinds,
  TerminalBridgeKinds,
  TerminalLimits,
  type Command,
  type DocumentState,
  type EcadError,
  type EntityId,
  type NewOwnerDeviceInput,
  type StripAccessoryKind,
  type StripEntry,
  type StripKind,
  type TerminalBridgeKind,
} from '@ecad/core/contracts';
import { openAssignArticle } from '../articles/articlesUi';
import { OwnerArticles } from '../articles/OwnerArticles';
import { pageLabelMap } from '../flows/pageLabels';
import { Modal } from '../ui/Modal';
import { CommitInput } from './CommitInput';
import {
  InsertableAccessories,
  bridgeCandidate,
  bridgesOfSelection,
  clickSelection,
  dropMove,
  insertBefore,
  stepMove,
  stripRows,
  type MoveRequest,
} from './stripWindowLogic';

export interface TerminalStripWindowProps {
  readonly state: DocumentState;
  /** Ein Befehl = ein Undo-Schritt; Fehler zeigt das Fenster an. */
  readonly execute: (command: Command) => EcadError | null;
  /** Mehrere Befehle als EIN Undo-Schritt. */
  readonly executeAll: (labelKey: string, commands: readonly Command[]) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  /** Struktur neuer Leisten (Seite der Zeichenfläche). */
  readonly newDevice: NewOwnerDeviceInput;
  readonly initialStripId?: EntityId | null | undefined;
  /** Sprung zur Darstellung (schließt das Fenster). */
  readonly onReveal: (pageId: EntityId, objectId: EntityId) => void;
  readonly onClose: () => void;
}

/**
 * Fenster „Klemmenleisten und Stecker“: Leisten links, Einträge der gewählten Leiste rechts mit Reihenfolge
 * (Ziehen oder Knöpfe), Name, Typ, Ebenen, Bemerkung, Brücken und Darstellungen. Jede Aktion ist genau ein
 * core-Befehl (ein Undo-Schritt).
 */
export function TerminalStripWindow(props: TerminalStripWindowProps) {
  const { state, describe } = props;
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const [stripId, setStripId] = useState<EntityId | null>(props.initialStripId ?? null);
  const [selected, setSelected] = useState<readonly EntityId[]>([]);
  const [anchor, setAnchor] = useState<EntityId | null>(null);
  const [newKind, setNewKind] = useState<StripKind>('terminalStrip');
  const [accessory, setAccessory] = useState<StripAccessoryKind>('endPlate');
  const [bridgeLevel, setBridgeLevel] = useState(1);
  const [bridgeKind, setBridgeKind] = useState<TerminalBridgeKind>('plugIn');
  const [renumberStart, setRenumberStart] = useState('1');
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const dragged = useRef<readonly EntityId[]>([]);

  const tree = useMemo(() => {
    const labels = pageLabelMap(state);
    return buildTerminalCableTree(state, {
      filter: '',
      formatDesignation: createStateDesignationFormatter(state),
      formatPageLabel: (pageId) => labels.get(pageId) ?? '',
    });
  }, [state]);
  const strips = tree.strips;
  const current =
    strips.find((s) => s.stripId === stripId) ?? (stripId === null ? strips[0] : undefined);
  const currentId = current?.stripId ?? null;
  const rows = useMemo(
    () => (currentId === null ? [] : stripRows(state, currentId)),
    [state, currentId],
  );
  const order = rows.map((r) => r.entry.id);
  const live = selected.filter((id) => order.includes(id));
  const types = useMemo(
    () =>
      [...state.terminalTypes.values()].sort((a, b) => naturalCompareDesignation(a.name, b.name)),
    [state],
  );
  const representations = new Map(current?.entries.map((e) => [e.entryId, e]) ?? []);
  const connector = current?.kind === 'connector';
  const entryKind = connector ? 'pin' : 'terminal';
  const entries: StripEntry[] = rows.map((r) => r.entry);
  const nextName = proposeStripEntryName(
    entries,
    entryKind,
    state.settings.terminals.entryNumbering,
  );
  const maxLevels = Math.max(
    1,
    ...entries.map((e) => (e.kind === 'terminal' && live.includes(e.id) ? e.levelCount : 1)),
  );

  const run = (command: Command): boolean => {
    const failure = props.execute(command);
    setError(failure === null ? null : describe(failure));
    return failure === null;
  };
  const runMove = (move: MoveRequest | null): void => {
    if (move !== null && currentId !== null) {
      run(moveEntries(currentId, move.entryIds, move.beforeEntryId));
    }
  };

  const onDragStart = (event: DragEvent, id: EntityId): void => {
    dragged.current = live.includes(id) ? live : [id];
    if (!live.includes(id)) setSelected([id]);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', 'ecad-strip-entries');
  };
  const indexAt = (event: DragEvent, index: number): number => {
    const box = event.currentTarget.getBoundingClientRect();
    return event.clientY <= box.top + box.height / 2 ? index : index + 1;
  };

  const bridgeLevels = Array.from({ length: maxLevels }, (_, i) => i + 1);

  return (
    <Modal
      title={t('strips.title')}
      testId="strip-window"
      onClose={props.onClose}
      error={error}
      wide
    >
      <div className="split-window">
        <div className="split-list" data-testid="strip-list">
          <ul>
            {strips.map((s) => (
              <li key={s.stripId}>
                <button
                  type="button"
                  data-testid="strip-item"
                  data-label={s.label}
                  className={s.stripId === currentId ? 'selected' : undefined}
                  onClick={() => {
                    setStripId(s.stripId);
                    setSelected([]);
                  }}
                >
                  {s.label === '' ? t('devices.unnamed') : s.label}
                  <span className="hint"> {t(`strips.kind.${s.kind}`)}</span>
                </button>
              </li>
            ))}
          </ul>
          {strips.length === 0 ? <p className="hint">{t('strips.empty')}</p> : null}
          <div className="row">
            <select
              data-testid="strip-new-kind"
              aria-label={t('strips.newKind')}
              value={newKind}
              onChange={(e) => {
                setNewKind(e.target.value as StripKind);
              }}
            >
              {StripKinds.map((k) => (
                <option key={k} value={k}>
                  {t(`strips.kind.${k}`)}
                </option>
              ))}
            </select>
            <button
              type="button"
              data-testid="strip-new"
              onClick={() => {
                run(createStrip({ kind: newKind, device: props.newDevice }));
              }}
            >
              {t('strips.new')}
            </button>
          </div>
          <button
            type="button"
            data-testid="strip-delete"
            disabled={currentId === null}
            onClick={() => {
              if (currentId !== null && run(deleteStrip(currentId, { keepDevice: false }))) {
                setStripId(null);
                setSelected([]);
              }
            }}
          >
            {t('strips.delete')}
          </button>
        </div>
        <div className="split-detail">
          {current === undefined ? (
            <p className="hint">{t('strips.choose')}</p>
          ) : (
            <>
              <p data-testid="strip-heading">
                <strong>{current.label}</strong> {current.description}{' '}
                <span className="hint">{t('strips.nextName', { name: nextName })}</span>
              </p>
              <table className="strip-table" data-testid="strip-entries">
                <thead>
                  <tr>
                    <th>{t('strips.column.position')}</th>
                    <th>{t('strips.column.kind')}</th>
                    <th>{t('strips.column.name')}</th>
                    <th>{t('strips.column.type')}</th>
                    <th>{t('strips.column.levels')}</th>
                    <th>{t('strips.column.description')}</th>
                    <th>{t('strips.column.bridges')}</th>
                    <th>{t('strips.column.representations')}</th>
                  </tr>
                </thead>
                <tbody
                  onDragLeave={() => {
                    setDropIndex(null);
                  }}
                >
                  {rows.map((row, index) => {
                    const e = row.entry;
                    const isSelected = live.includes(e.id);
                    const reps = representations.get(e.id)?.representations ?? [];
                    const classes = [
                      isSelected ? 'selected' : '',
                      dropIndex === index ? 'drop-before' : '',
                      dropIndex === index + 1 && index === rows.length - 1 ? 'drop-after' : '',
                    ]
                      .filter((c) => c !== '')
                      .join(' ');
                    return (
                      <tr
                        key={e.id}
                        data-testid="strip-entry-row"
                        data-entry-id={e.id}
                        data-kind={e.kind === 'accessory' ? e.accessory : e.kind}
                        data-name={e.kind === 'accessory' ? '' : e.name}
                        aria-selected={isSelected}
                        className={classes === '' ? undefined : classes}
                        draggable
                        onDragStart={(event) => {
                          onDragStart(event, e.id);
                        }}
                        onDragOver={(event) => {
                          event.preventDefault();
                          event.dataTransfer.dropEffect = 'move';
                          setDropIndex(indexAt(event, index));
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          const target = indexAt(event, index);
                          setDropIndex(null);
                          runMove(dropMove(order, dragged.current, target));
                          dragged.current = [];
                        }}
                        onDragEnd={() => {
                          setDropIndex(null);
                        }}
                        onClick={(event) => {
                          if (event.target instanceof HTMLInputElement) return;
                          if (event.target instanceof HTMLSelectElement) return;
                          setSelected(
                            clickSelection(order, live, anchor, e.id, {
                              ctrl: event.ctrlKey || event.metaKey,
                              shift: event.shiftKey,
                            }),
                          );
                          if (!event.shiftKey) setAnchor(e.id);
                        }}
                      >
                        <td data-testid="entry-position">{row.position}</td>
                        <td>
                          {e.kind === 'accessory'
                            ? t(`navigator.accessory.${e.accessory}`)
                            : t(`strips.entryKind.${e.kind}`)}
                        </td>
                        <td>
                          {e.kind === 'accessory' ? (
                            <CommitInput
                              testId="entry-label"
                              label={t('strips.column.label')}
                              value={e.label}
                              maxLength={TerminalLimits.labelMaxLength}
                              onCommit={(text) => {
                                run(updateEntry(e.id, { kind: 'accessory', label: text }));
                              }}
                            />
                          ) : (
                            <CommitInput
                              testId="entry-name"
                              label={t('strips.column.name')}
                              value={e.name}
                              className={reps.length === 0 ? 'reserve' : undefined}
                              maxLength={TerminalLimits.entryNameMaxLength}
                              onCommit={(text) => {
                                run(updateEntry(e.id, { kind: e.kind, name: text.trim() }));
                              }}
                            />
                          )}
                        </td>
                        <td>
                          {e.kind === 'terminal' ? (
                            <select
                              data-testid="entry-type"
                              aria-label={t('strips.column.type')}
                              value={e.terminalTypeId ?? ''}
                              onChange={(event) => {
                                run(
                                  updateEntry(e.id, {
                                    kind: 'terminal',
                                    terminalTypeId:
                                      event.target.value === '' ? null : event.target.value,
                                  }),
                                );
                              }}
                            >
                              <option value="">{t('strips.noType')}</option>
                              {types.map((type) => (
                                <option key={type.id} value={type.id}>
                                  {type.name}
                                </option>
                              ))}
                            </select>
                          ) : null}
                        </td>
                        <td>
                          {e.kind === 'terminal' ? (
                            <select
                              data-testid="entry-levels"
                              aria-label={t('strips.column.levels')}
                              value={String(e.levelCount)}
                              disabled={e.terminalTypeId !== null}
                              onChange={(event) => {
                                run(
                                  updateEntry(e.id, {
                                    kind: 'terminal',
                                    levelCount: Number(event.target.value),
                                  }),
                                );
                              }}
                            >
                              {Array.from({ length: TerminalLimits.maxLevels }, (_, i) => (
                                <option key={i} value={String(i + 1)}>
                                  {i + 1}
                                </option>
                              ))}
                            </select>
                          ) : null}
                        </td>
                        <td>
                          {e.kind === 'accessory' ? null : (
                            <CommitInput
                              testId="entry-description"
                              label={t('strips.column.description')}
                              value={e.description}
                              maxLength={TerminalLimits.descriptionMaxLength}
                              onCommit={(text) => {
                                run(updateEntry(e.id, { kind: e.kind, description: text }));
                              }}
                            />
                          )}
                        </td>
                        <td data-testid="entry-bridges">{row.bridges}</td>
                        <td data-testid="entry-representations">
                          {e.kind === 'accessory' ? null : reps.length === 0 ? (
                            <span className="hint">{t('strips.reserve')}</span>
                          ) : (
                            reps.map((r) => (
                              <button
                                type="button"
                                key={`${r.objectId}-${String(r.level)}`}
                                className="link"
                                data-testid="entry-reveal"
                                title={t('strips.reveal')}
                                onClick={() => {
                                  props.onReveal(r.pageId, r.objectId);
                                }}
                              >
                                {r.level > 1 ? `${r.pageLabel} (${String(r.level)})` : r.pageLabel}
                              </button>
                            ))
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="row wrap" data-testid="strip-actions">
                <button
                  type="button"
                  data-testid="entry-up"
                  disabled={live.length === 0}
                  onClick={() => {
                    runMove(stepMove(order, live, -1));
                  }}
                >
                  {t('strips.up')}
                </button>
                <button
                  type="button"
                  data-testid="entry-down"
                  disabled={live.length === 0}
                  onClick={() => {
                    runMove(stepMove(order, live, 1));
                  }}
                >
                  {t('strips.down')}
                </button>
                <button
                  type="button"
                  data-testid="entry-add"
                  onClick={() => {
                    run(
                      addEntries(
                        current.stripId,
                        [{ kind: entryKind }],
                        insertBefore(entries, new Set(live)),
                      ),
                    );
                  }}
                >
                  {connector ? t('strips.addPin') : t('strips.addTerminal')}
                </button>
                {connector ? null : (
                  <>
                    <select
                      data-testid="accessory-kind"
                      aria-label={t('strips.accessoryKind')}
                      value={accessory}
                      onChange={(event) => {
                        setAccessory(event.target.value as StripAccessoryKind);
                      }}
                    >
                      {InsertableAccessories.map((a) => (
                        <option key={a} value={a}>
                          {t(`navigator.accessory.${a}`)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      data-testid="accessory-add"
                      onClick={() => {
                        run(
                          addEntries(
                            current.stripId,
                            [{ kind: 'accessory', accessory }],
                            insertBefore(entries, new Set(live)),
                          ),
                        );
                      }}
                    >
                      {t('strips.addAccessory')}
                    </button>
                    <button
                      type="button"
                      data-testid="accessories-complete"
                      onClick={() => {
                        run(insertMissingAccessories(current.stripId));
                      }}
                    >
                      {t('strips.completeAccessories')}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  data-testid="entry-delete"
                  disabled={live.length === 0}
                  onClick={() => {
                    if (run(deleteEntries(live))) setSelected([]);
                  }}
                >
                  {t('strips.deleteEntries')}
                </button>
              </div>
              <div className="row wrap">
                <input
                  data-testid="renumber-start"
                  aria-label={t('strips.renumberStart')}
                  inputMode="numeric"
                  size={4}
                  value={renumberStart}
                  onChange={(event) => {
                    setRenumberStart(event.target.value);
                  }}
                />
                <button
                  type="button"
                  data-testid="entry-renumber"
                  onClick={() => {
                    const start = Number(renumberStart.trim());
                    if (!Number.isSafeInteger(start) || start < 0) {
                      setError(t('strips.invalidStart'));
                      return;
                    }
                    const chosen = live.filter(
                      (id) => state.stripEntries.get(id)?.kind === entryKind,
                    );
                    run(
                      renumberEntries(current.stripId, {
                        start,
                        entryIds: chosen.length === 0 ? undefined : chosen,
                      }),
                    );
                  }}
                >
                  {live.length === 0 ? t('strips.renumberAll') : t('strips.renumberSelected')}
                </button>
                <button
                  type="button"
                  data-testid="entry-sort"
                  onClick={() => {
                    run(sortEntriesByName(current.stripId));
                  }}
                >
                  {t('strips.sort')}
                </button>
              </div>
              {connector ? null : (
                <div className="row wrap" data-testid="bridge-actions">
                  <select
                    data-testid="bridge-level"
                    aria-label={t('strips.bridge.level')}
                    value={String(Math.min(bridgeLevel, maxLevels))}
                    onChange={(event) => {
                      setBridgeLevel(Number(event.target.value));
                    }}
                  >
                    {bridgeLevels.map((level) => (
                      <option key={level} value={String(level)}>
                        {t('strips.bridge.levelOption', { level })}
                      </option>
                    ))}
                  </select>
                  <select
                    data-testid="bridge-kind"
                    aria-label={t('strips.bridge.kind')}
                    value={bridgeKind}
                    onChange={(event) => {
                      setBridgeKind(event.target.value as TerminalBridgeKind);
                    }}
                  >
                    {TerminalBridgeKinds.map((k) => (
                      <option key={k} value={k}>
                        {t(`strips.bridge.kindOption.${k}`)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    data-testid="bridge-create"
                    disabled={live.length < 2}
                    onClick={() => {
                      const level = Math.min(bridgeLevel, maxLevels);
                      const candidate = bridgeCandidate(state, current.stripId, live, level);
                      if (!candidate.ok) {
                        setError(t(candidate.reasonKey));
                        return;
                      }
                      run(
                        createBridge({
                          stripId: current.stripId,
                          level,
                          kind: bridgeKind,
                          entryIds: candidate.entryIds,
                        }),
                      );
                    }}
                  >
                    {t('strips.bridge.create')}
                  </button>
                  <button
                    type="button"
                    data-testid="bridge-delete"
                    disabled={bridgesOfSelection(state, current.stripId, live).length === 0}
                    onClick={() => {
                      const ids = bridgesOfSelection(state, current.stripId, live);
                      const failure = props.executeAll(
                        'commands.deleteBridge',
                        ids.map((id) => deleteBridge(id)),
                      );
                      setError(failure === null ? null : describe(failure));
                    }}
                  >
                    {t('strips.bridge.delete')}
                  </button>
                </div>
              )}
              <div data-testid="strip-articles">
                <OwnerArticles
                  state={state}
                  owner={{ kind: 'device', id: current.deviceId }}
                  label={t('articles.assign.ofStrip', { name: current.label })}
                  execute={run}
                  onInvalid={setError}
                />
                {live.length === 1 && live[0] !== undefined ? (
                  <OwnerArticles
                    state={state}
                    owner={{ kind: 'stripEntry', id: live[0] }}
                    label={t('articles.assign.ofEntry')}
                    execute={run}
                    onInvalid={setError}
                  />
                ) : null}
                {live.length > 1 ? (
                  <button
                    type="button"
                    data-testid="assign-article-entries"
                    onClick={() => {
                      openAssignArticle(live.map((id) => ({ kind: 'stripEntry', id })));
                    }}
                  >
                    {t('articles.assign.ofEntries', { count: live.length })}
                  </button>
                ) : null}
                {bridgesOfSelection(state, current.stripId, live).map((id) => (
                  <OwnerArticles
                    key={id}
                    state={state}
                    owner={{ kind: 'terminalBridge', id }}
                    label={t('articles.assign.ofBridge')}
                    execute={run}
                    onInvalid={setError}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
