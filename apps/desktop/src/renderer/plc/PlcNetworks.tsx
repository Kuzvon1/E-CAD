import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  addNode,
  createdEntityIds,
  createNetwork,
  createStateDesignationFormatter,
  deleteNetwork,
  naturalCompareDesignation,
  removeNode,
  updateNetwork,
  updateNode,
} from '@ecad/core';
import type { ChangeSet, Command, DocumentState, EcadResult, EntityId } from '@ecad/core/contracts';
import { CommitInput } from '../terminals/CommitInput';
import { Field, Modal } from '../ui/Modal';
import { nextName } from './plcWindowLogic';

export interface PlcNetworksProps {
  readonly state: DocumentState;
  /** Führt aus und zeigt Fehler im Fenster. */
  readonly run: (command: Command) => EcadResult<ChangeSet>;
}

/** Reiter „Netzwerke“: Bussysteme und ihre Teilnehmer nach Adresse. */
export function PlcNetworks(props: PlcNetworksProps) {
  const { state, run } = props;
  const { t } = useTranslation();
  const [selected, setSelected] = useState<EntityId | null>(null);
  const [deviceId, setDeviceId] = useState('');
  const [address, setAddress] = useState('');
  const [nodeName, setNodeName] = useState('');
  const [deleting, setDeleting] = useState(false);
  const format = createStateDesignationFormatter(state);
  const networks = [...state.busNetworks.values()].sort((a, b) =>
    naturalCompareDesignation(a.name, b.name),
  );
  const current = networks.find((n) => n.id === selected) ?? networks[0];
  const nodes =
    current === undefined
      ? []
      : state
          .getBusNodeIds(current.id)
          .map((id) => state.busNodes.get(id))
          .filter((n) => n !== undefined)
          .sort((a, b) => naturalCompareDesignation(a.address, b.address));
  const labelOf = (id: EntityId): string => {
    const d = state.devices.get(id);
    return d === undefined ? '' : format(d);
  };
  const used = new Set(nodes.map((n) => n.deviceId));
  const candidates = [...state.devices.values()]
    .filter((d) => !used.has(d.id))
    .map((d) => ({ id: d.id, label: format(d), description: d.description }))
    .filter((d) => d.label !== '')
    .sort((a, b) => naturalCompareDesignation(a.label, b.label));
  const chosen = candidates.some((d) => d.id === deviceId) ? deviceId : '';

  const add = (): void => {
    if (current === undefined || chosen === '') return;
    const result = run(
      addNode({
        networkId: current.id,
        deviceId: chosen,
        address: address.trim(),
        nodeName: nodeName.trim(),
      }),
    );
    if (result.ok) {
      setDeviceId('');
      setAddress('');
      setNodeName('');
    }
  };
  const onEnter = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      add();
    }
  };

  return (
    <div className="split-window plc-split">
      <div className="split-list">
        <ul>
          {networks.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                data-testid="plc-network-item"
                data-label={n.name}
                className={n.id === current?.id ? 'selected' : undefined}
                onClick={() => {
                  setSelected(n.id);
                }}
              >
                {n.name}
                <span className="hint"> {n.protocol}</span>
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          data-testid="plc-network-new"
          onClick={() => {
            const result = run(
              createNetwork({
                name: nextName(
                  t('plc.window.networkPrefix'),
                  networks.map((n) => n.name),
                ),
                protocol: '',
                description: '',
              }),
            );
            if (result.ok) {
              setSelected(createdEntityIds(result.value, 'busNetwork')[0] ?? null);
            }
          }}
        >
          {t('plc.window.newNetwork')}
        </button>
      </div>
      <div className="split-detail">
        {current === undefined ? (
          <p className="hint" data-testid="plc-no-network">
            {t('plc.window.noNetwork')}
          </p>
        ) : (
          <>
            <div className="plc-fields">
              {(['name', 'protocol', 'description'] as const).map((key) => (
                <Field key={key} label={t(`plc.network.${key}`)}>
                  <CommitInput
                    testId={`plc-network-${key}`}
                    label={t(`plc.network.${key}`)}
                    value={current[key]}
                    maxLength={key === 'name' ? 64 : 200}
                    onCommit={(value) => {
                      run(updateNetwork(current.id, { [key]: value.trim() }));
                    }}
                  />
                </Field>
              ))}
            </div>
            <table className="strip-table plc-table" data-testid="plc-nodes">
              <thead>
                <tr>
                  <th>{t('plc.network.address')}</th>
                  <th>{t('plc.network.nodeName')}</th>
                  <th>{t('plc.network.device')}</th>
                  <th>{t('plc.field.functionText')}</th>
                  <th className="narrow" aria-label={t('plc.column.actions')} />
                </tr>
              </thead>
              <tbody>
                {nodes.map((n) => (
                  <tr key={n.id} data-testid="plc-node-row">
                    {(['address', 'nodeName'] as const).map((key) => (
                      <td key={key}>
                        <CommitInput
                          testId={`plc-node-${key}`}
                          label={t(`plc.network.${key}`)}
                          value={n[key]}
                          maxLength={200}
                          onCommit={(value) => {
                            run(updateNode(n.id, { [key]: value.trim() }));
                          }}
                        />
                      </td>
                    ))}
                    <td>{labelOf(n.deviceId)}</td>
                    <td>{state.devices.get(n.deviceId)?.description ?? ''}</td>
                    <td className="narrow">
                      <button
                        type="button"
                        className="icon"
                        data-testid="plc-node-remove"
                        aria-label={t('plc.network.remove')}
                        title={t('plc.network.remove')}
                        onClick={() => {
                          run(removeNode(n.id));
                        }}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {nodes.length === 0 ? <p className="hint">{t('plc.window.noNodes')}</p> : null}
            <div className="row wrap">
              <select
                data-testid="plc-node-device"
                aria-label={t('plc.network.device')}
                value={chosen}
                onChange={(e) => {
                  setDeviceId(e.target.value);
                }}
              >
                <option value="">{t('plc.network.chooseDevice')}</option>
                {candidates.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.description === '' ? d.label : `${d.label} · ${d.description}`}
                  </option>
                ))}
              </select>
              <input
                data-testid="plc-node-new-address"
                aria-label={t('plc.network.address')}
                placeholder={t('plc.network.address')}
                size={10}
                value={address}
                onChange={(e) => {
                  setAddress(e.target.value);
                }}
                onKeyDown={onEnter}
              />
              <input
                data-testid="plc-node-new-name"
                aria-label={t('plc.network.nodeName')}
                placeholder={t('plc.network.nodeName')}
                size={14}
                value={nodeName}
                onChange={(e) => {
                  setNodeName(e.target.value);
                }}
                onKeyDown={onEnter}
              />
              <button
                type="button"
                data-testid="plc-node-add"
                disabled={chosen === ''}
                onClick={add}
              >
                {t('plc.network.add')}
              </button>
              <span className="spacer" />
              <button
                type="button"
                data-testid="plc-network-delete"
                onClick={() => {
                  setDeleting(true);
                }}
              >
                {t('plc.window.deleteNetwork')}
              </button>
            </div>
          </>
        )}
      </div>
      {deleting && current !== undefined ? (
        <Modal
          title={t('plc.window.deleteNetwork')}
          testId="plc-delete-network"
          onClose={() => {
            setDeleting(false);
          }}
          onSubmit={() => {
            setDeleting(false);
            run(deleteNetwork(current.id));
          }}
          submitLabel={t('plc.window.delete')}
        >
          <p>{t('plc.window.deleteNetworkMessage', { name: current.name })}</p>
        </Modal>
      ) : null}
    </div>
  );
}
