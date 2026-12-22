import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildPlcTree,
  computePlcAssignments,
  createdEntityIds,
  createStation,
  deleteStation,
  updateStation,
} from '@ecad/core';
import type {
  ChangeSet,
  Command,
  ConnectivityModel,
  DocumentState,
  EcadError,
  EcadResult,
  EntityId,
  NewOwnerDeviceInput,
  PlcStation,
} from '@ecad/core/contracts';
import { CommitInput } from '../terminals/CommitInput';
import { Field, Modal } from '../ui/Modal';
import { NewModuleDialog, type PlcTransaction } from './NewModuleDialog';
import { PlcModuleDetail } from './PlcModuleDetail';
import { PlcNetworks } from './PlcNetworks';
import { nextName } from './plcWindowLogic';

/** Auswahl beim Öffnen (aus dem Navigator). */
export type PlcWindowFocus =
  | { readonly type: 'station'; readonly id: EntityId }
  | { readonly type: 'module'; readonly id: EntityId };

export interface PlcWindowProps {
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel | null;
  readonly newDevice: NewOwnerDeviceInput;
  readonly initialFocus?: PlcWindowFocus | undefined;
  readonly execute: (command: Command) => EcadResult<ChangeSet>;
  readonly transaction: PlcTransaction;
  readonly describe: (error: EcadError) => string;
  /** Sprung zur Darstellung (schließt das Fenster). */
  readonly onReveal: (pageId: EntityId, objectId: EntityId) => void;
  /** SPS-Belegung exportieren bzw. importieren. */
  readonly onExchange: (kind: 'export' | 'import') => void;
  readonly onClose: () => void;
}

/**
 * Fenster „SPS und Bus“: Reiter „Hardware“ (Stationen und Baugruppen links, Kanäle rechts) und „Netzwerke“.
 * Jede Änderung ist ein Undo-Schritt.
 */
export function PlcWindow(props: PlcWindowProps) {
  const { state, connectivity, describe } = props;
  const { t } = useTranslation();
  const [tab, setTab] = useState<'hardware' | 'networks'>('hardware');
  const [error, setError] = useState<string | null>(null);
  const [focus, setFocus] = useState<PlcWindowFocus | null>(props.initialFocus ?? null);
  const [creating, setCreating] = useState(false);
  const [deletingStation, setDeletingStation] = useState<PlcStation | null>(null);
  const tree = useMemo(() => buildPlcTree(state), [state]);
  const assignments = useMemo(
    () => (connectivity === null ? null : computePlcAssignments(state, connectivity)),
    [state, connectivity],
  );

  const run = (command: Command): EcadResult<ChangeSet> => {
    const result = props.execute(command);
    setError(result.ok ? null : describe(result.error));
    return result;
  };
  const runOk = (command: Command): boolean => run(command).ok;

  // Ohne (gültige) Auswahl die erste Baugruppe, sonst die erste Station
  const firstModule = tree
    .flatMap((n) => (n.type === 'station' ? n.children : []))
    .find((n) => n.type === 'module');
  const station = focus?.type === 'station' ? state.plcStations.get(focus.id) : undefined;
  const module =
    focus?.type === 'module'
      ? state.plcModules.get(focus.id)
      : station === undefined && firstModule?.type === 'module'
        ? state.plcModules.get(firstModule.moduleId)
        : undefined;
  const shownStation =
    station ?? (module === undefined ? [...state.plcStations.values()][0] : undefined);
  const empty = state.plcStations.size === 0 && state.plcModules.size === 0;

  const newStation = (): void => {
    const names = [...state.plcStations.values()].map((s) => s.name);
    const result = run(
      createStation({ name: nextName('SPS', names), description: '', controllerId: null }),
    );
    const id = result.ok ? createdEntityIds(result.value, 'plcStation')[0] : undefined;
    if (id !== undefined) setFocus({ type: 'station', id });
  };

  return (
    <>
      <Modal
        title={t('plc.window.title')}
        testId="plc-window"
        onClose={props.onClose}
        error={error}
        wide
      >
        <div className="plc-tabs" role="tablist">
          {(['hardware', 'networks'] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              data-testid={`plc-tab-${id}`}
              onClick={() => {
                setError(null);
                setTab(id);
              }}
            >
              {t(`plc.window.tab.${id}`)}
            </button>
          ))}
          <span className="spacer" />
          {(['export', 'import'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              data-testid={`plc-window-${kind}`}
              onClick={() => {
                props.onExchange(kind);
              }}
            >
              {t(`plc.window.${kind}`)}
            </button>
          ))}
        </div>
        {tab === 'networks' ? (
          <PlcNetworks state={state} run={run} />
        ) : (
          <div className="split-window plc-split">
            <div className="split-list" data-testid="plc-tree">
              <ul>
                {tree.map((node) =>
                  node.type !== 'station' ? null : (
                    <li key={node.stationId ?? 'none'}>
                      {node.stationId === null ? (
                        <div className="plc-group">{t('plc.noStation')}</div>
                      ) : (
                        <button
                          type="button"
                          data-testid="plc-station-item"
                          data-label={node.label}
                          className={
                            module === undefined && shownStation?.id === node.stationId
                              ? 'selected plc-station'
                              : 'plc-station'
                          }
                          onClick={() => {
                            if (node.stationId !== null) {
                              setFocus({ type: 'station', id: node.stationId });
                            }
                          }}
                        >
                          {node.label}
                        </button>
                      )}
                      <ul>
                        {node.children.map((child) =>
                          child.type !== 'module' ? null : (
                            <li key={child.moduleId}>
                              <button
                                type="button"
                                data-testid="plc-module-item"
                                data-label={child.label}
                                className={
                                  module?.id === child.moduleId
                                    ? 'selected plc-module'
                                    : 'plc-module'
                                }
                                onClick={() => {
                                  setFocus({ type: 'module', id: child.moduleId });
                                }}
                              >
                                {child.label === '' ? t('devices.unnamed') : child.label}
                                <span className="hint">
                                  {state.plcModules.get(child.moduleId)?.typeLabel}
                                </span>
                              </button>
                            </li>
                          ),
                        )}
                      </ul>
                    </li>
                  ),
                )}
              </ul>
              <button type="button" data-testid="plc-station-new" onClick={newStation}>
                {t('plc.window.newStation')}
              </button>
              <button
                type="button"
                data-testid="plc-module-new"
                onClick={() => {
                  setCreating(true);
                }}
              >
                {t('plc.newModule.open')}
              </button>
            </div>
            <div className="split-detail">
              {empty ? (
                <p data-testid="plc-empty">{t('plc.window.empty')}</p>
              ) : module !== undefined ? (
                <PlcModuleDetail
                  key={module.id}
                  state={state}
                  module={module}
                  assignments={assignments}
                  run={runOk}
                  onError={setError}
                  onReveal={props.onReveal}
                />
              ) : shownStation !== undefined ? (
                <StationDetail
                  key={shownStation.id}
                  state={state}
                  station={shownStation}
                  run={runOk}
                  onDelete={() => {
                    setDeletingStation(shownStation);
                  }}
                />
              ) : null}
            </div>
          </div>
        )}
      </Modal>
      {creating ? (
        <NewModuleDialog
          state={state}
          definition={null}
          newDevice={props.newDevice}
          initialStationId={module?.stationId ?? shownStation?.id}
          transaction={props.transaction}
          describe={describe}
          onCreated={(id) => {
            setCreating(false);
            setError(null);
            setFocus({ type: 'module', id });
          }}
          onClose={() => {
            setCreating(false);
          }}
        />
      ) : null}
      {deletingStation === null ? null : (
        <Modal
          title={t('plc.window.deleteStation')}
          testId="plc-delete-station"
          onClose={() => {
            setDeletingStation(null);
          }}
          onSubmit={() => {
            setDeletingStation(null);
            run(deleteStation(deletingStation.id));
          }}
          submitLabel={t('plc.window.delete')}
        >
          <p>{t('plc.window.deleteStationMessage', { name: deletingStation.name })}</p>
        </Modal>
      )}
    </>
  );
}

function StationDetail(props: {
  readonly state: DocumentState;
  readonly station: PlcStation;
  readonly run: (command: Command) => boolean;
  readonly onDelete: () => void;
}) {
  const { state, station, run } = props;
  const { t } = useTranslation();
  const stations = [...state.plcStations.values()].sort((a, b) => a.name.localeCompare(b.name));
  const hasRemotes = stations.some((s) => s.controllerId === station.id);
  return (
    <>
      <p data-testid="plc-station-heading">
        <strong>{station.name}</strong>
      </p>
      <div className="plc-fields">
        {(['name', 'description'] as const).map((key) => (
          <Field key={key} label={t(`plc.station.${key}`)}>
            <CommitInput
              testId={`plc-station-${key}`}
              label={t(`plc.station.${key}`)}
              value={station[key]}
              maxLength={key === 'name' ? 64 : 200}
              onCommit={(value) => {
                run(updateStation(station.id, { [key]: value.trim() }));
              }}
            />
          </Field>
        ))}
        <Field label={t('plc.station.controller')}>
          <select
            data-testid="plc-station-controller"
            value={station.controllerId ?? ''}
            disabled={hasRemotes}
            onChange={(e) => {
              run(
                updateStation(station.id, {
                  controllerId: e.target.value === '' ? null : e.target.value,
                }),
              );
            }}
          >
            <option value="">{t('plc.station.ownController')}</option>
            {stations
              .filter((s) => s.id !== station.id && s.controllerId === null)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {t('plc.station.remoteOf', { name: s.name })}
                </option>
              ))}
          </select>
        </Field>
      </div>
      <p className="hint">{t('plc.station.hint')}</p>
      <div className="row">
        <button type="button" data-testid="plc-station-delete" onClick={props.onDelete}>
          {t('plc.window.deleteStation')}
        </button>
      </div>
    </>
  );
}
