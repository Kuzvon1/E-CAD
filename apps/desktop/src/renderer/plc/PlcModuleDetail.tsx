import { useMemo, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  addChannels,
  assignAddresses,
  createPropertyEditCommand,
  createStateDesignationFormatter,
  deleteChannels,
  deleteModule,
  formatPlcAddress,
  parsePlcAddress,
  updateChannels,
  updateModule,
} from '@ecad/core';
import {
  PlcSignalTypeInfo,
  PlcSignalTypes,
  type Command,
  type DocumentState,
  type EntityId,
  type PlcAssignmentModel,
  type PlcChannel,
  type PlcChannelInput,
  type PlcModule,
  type PlcSignalType,
} from '@ecad/core/contracts';
import { pageLabelMap } from '../flows/pageLabels';
import { CommitInput } from '../terminals/CommitInput';
import { Field, Modal } from '../ui/Modal';
import {
  areasOf,
  formatTerminals,
  newChannelInput,
  nextFreeByte,
  parseStartBytes,
  parseTerminals,
  sharedChannels,
  SignalShort,
} from './plcWindowLogic';

export interface PlcModuleDetailProps {
  readonly state: DocumentState;
  readonly module: PlcModule;
  readonly assignments: PlcAssignmentModel | null;
  /** Führt aus und zeigt Fehler im Fenster; `true` = erfolgreich. */
  readonly run: (command: Command) => boolean;
  readonly onError: (message: string) => void;
  readonly onReveal: (pageId: EntityId, objectId: EntityId) => void;
}

/** Spalten mit Eingabefeld; Eingabe bzw. Pfeil auf/ab springt in dieselbe Spalte der Nachbarzeile. */
function moveFocus(event: KeyboardEvent<HTMLTableSectionElement>): void {
  const step =
    event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' || event.key === 'Enter' ? 1 : 0;
  const input = event.target;
  if (step === 0 || !(input instanceof HTMLInputElement)) return;
  const column = input.closest('td')?.cellIndex;
  const row = input.closest('tr');
  const next = step < 0 ? row?.previousElementSibling : row?.nextElementSibling;
  if (column === undefined || !(next instanceof HTMLTableRowElement)) return;
  event.preventDefault();
  const target = next.cells[column]?.querySelector('input');
  // erst nach dem Übernehmen wechseln, sonst übernähme das Verlassen des Felds ein zweites Mal
  setTimeout(() => {
    target?.focus();
    target?.select();
  }, 0);
}

/** Rechte Seite des Fensters für eine Baugruppe: Stammdaten, Adressvergabe, Kanaltabelle. */
export function PlcModuleDetail(props: PlcModuleDetailProps) {
  const { state, module, run } = props;
  const { t } = useTranslation();
  const [inputByte, setInputByte] = useState<string | null>(null);
  const [outputByte, setOutputByte] = useState<string | null>(null);
  const [addType, setAddType] = useState<PlcSignalType | null>(null);
  const [confirm, setConfirm] = useState<'module' | { readonly channel: PlcChannel } | null>(null);
  const style = state.settings.plc.addressStyle;
  const device = state.devices.get(module.deviceId);
  const format = useMemo(() => createStateDesignationFormatter(state), [state]);
  const pageLabels = useMemo(() => pageLabelMap(state), [state]);
  const designation = device === undefined ? '' : format(device);
  const channels = state
    .getPlcChannelIds(module.id)
    .map((id) => state.plcChannels.get(id))
    .filter((c): c is PlcChannel => c !== undefined);
  const areas = areasOf(channels);
  const signalType = addType ?? channels[0]?.signalType ?? 'digitalInput';
  const conflicting = new Set(
    props.assignments?.addressConflicts.flatMap((c) => c.channelIds) ?? [],
  );
  const stations = [...state.plcStations.values()].sort((a, b) => a.name.localeCompare(b.name));

  const editDevice = (key: 'device.designation' | 'device.description', value: string): void => {
    const command = createPropertyEditCommand({ type: 'device', id: module.deviceId }, [
      { key, value },
    ]);
    if (command.ok) run(command.value);
  };
  const patch = (id: EntityId, change: Partial<PlcChannelInput>): void => {
    run(updateChannels([{ id, patch: change }]));
  };
  const setAddress = (channel: PlcChannel, text: string): void => {
    if (text.trim() === '') {
      patch(channel.id, { address: null });
      return;
    }
    const parsed = parsePlcAddress(text);
    if (!parsed.ok) {
      props.onError(t(`plc.address.${String(parsed.error.params?.['reason'])}`));
      return;
    }
    const info = PlcSignalTypeInfo[channel.signalType];
    if (parsed.value.area !== info.area || parsed.value.bits !== info.bits) {
      props.onError(t('commandErrors.plc.address.kindMismatch'));
      return;
    }
    patch(channel.id, { address: parsed.value.address });
  };

  const byteText = {
    input:
      inputByte ??
      String(channelStart(channels, 'input') ?? nextFreeByte(state, module.stationId, 'input')),
    output:
      outputByte ??
      String(channelStart(channels, 'output') ?? nextFreeByte(state, module.stationId, 'output')),
  };
  const assign = (): void => {
    const start = parseStartBytes(
      areas.includes('input') ? byteText.input : '',
      areas.includes('output') ? byteText.output : '',
    );
    if (start === null) {
      props.onError(t('plc.newModule.invalidByte'));
      return;
    }
    run(assignAddresses(module.id, start));
  };

  const representations = channels.reduce(
    (sum, c) => sum + new Set(state.getPlcChannelUsage(c.id).map((u) => u.objectId)).size,
    0,
  );

  const deviceNames = (ids: readonly EntityId[]): string =>
    ids
      .map((id) => {
        const d = state.devices.get(id);
        return d === undefined ? '' : format(d);
      })
      .join(', ');

  return (
    <>
      <p data-testid="plc-module-heading">
        <strong>{designation === '' ? t('devices.unnamed') : designation}</strong>{' '}
        <span className="hint">{module.typeLabel}</span>
      </p>
      <div className="plc-fields">
        <Field label={t('plc.field.designation')}>
          <CommitInput
            testId="plc-module-designation"
            label={t('plc.field.designation')}
            value={designation}
            onCommit={(value) => {
              editDevice('device.designation', value);
            }}
          />
        </Field>
        <Field label={t('plc.field.functionText')}>
          <CommitInput
            testId="plc-module-description"
            label={t('plc.field.functionText')}
            value={device?.description ?? ''}
            maxLength={200}
            onCommit={(value) => {
              editDevice('device.description', value);
            }}
          />
        </Field>
        <Field label={t('plc.field.typeLabel')}>
          <CommitInput
            testId="plc-module-type"
            label={t('plc.field.typeLabel')}
            value={module.typeLabel}
            maxLength={200}
            onCommit={(value) => {
              run(updateModule(module.id, { typeLabel: value.trim() }));
            }}
          />
        </Field>
        <Field label={t('plc.field.station')}>
          <select
            data-testid="plc-module-station"
            value={module.stationId ?? ''}
            onChange={(e) => {
              run(
                updateModule(module.id, {
                  stationId: e.target.value === '' ? null : e.target.value,
                }),
              );
            }}
          >
            <option value="">{t('plc.noStation')}</option>
            {stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        {(['rack', 'slot'] as const).map((key) => (
          <Field key={key} label={t(`plc.field.${key}`)}>
            <CommitInput
              testId={`plc-module-${key}`}
              label={t(`plc.field.${key}`)}
              inputMode="numeric"
              value={String(module[key])}
              onCommit={(value) => {
                const n = Number(value.trim());
                if (value.trim() === '' || !Number.isInteger(n) || n < 0 || n > 255) {
                  props.onError(t('plc.newModule.invalidSlot'));
                  return;
                }
                run(updateModule(module.id, { [key]: n }));
              }}
            />
          </Field>
        ))}
      </div>

      {channels.length === 0 ? (
        <p className="hint" data-testid="plc-no-channels">
          {t('plc.window.noChannels')}
        </p>
      ) : (
        <>
          <div className="row wrap">
            {areas.map((area) => (
              <label key={area} className="plc-inline">
                {t(area === 'input' ? 'plc.field.startInput' : 'plc.field.startOutput')}
                <input
                  data-testid={`plc-start-${area}`}
                  inputMode="numeric"
                  size={6}
                  value={byteText[area]}
                  onChange={(e) => {
                    (area === 'input' ? setInputByte : setOutputByte)(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      assign();
                    }
                  }}
                />
              </label>
            ))}
            <button type="button" data-testid="plc-assign-addresses" onClick={assign}>
              {t('plc.window.assignAddresses')}
            </button>
          </div>
          <table className="strip-table plc-table" data-testid="plc-channels">
            <thead>
              <tr>
                <th className="narrow">{t('plc.column.channel')}</th>
                <th className="narrow">{t('plc.column.type')}</th>
                <th className="terminals">{t('plc.column.terminals')}</th>
                <th className="short">{t('plc.column.address')}</th>
                <th className="wide">{t('plc.column.tagName')}</th>
                <th className="wide">{t('plc.column.comment')}</th>
                <th className="short">{t('plc.column.signal')}</th>
                <th>{t('plc.column.device')}</th>
                <th>{t('plc.column.page')}</th>
                <th className="narrow" aria-label={t('plc.column.actions')} />
              </tr>
            </thead>
            <tbody onKeyDown={moveFocus}>
              {channels.map((c) => {
                const found = props.assignments?.channels.get(c.id);
                const conflict = conflicting.has(c.id);
                return (
                  <tr key={c.id} data-testid="plc-channel-row" data-name={c.name}>
                    <td className="narrow">{c.name}</td>
                    <td
                      className="narrow"
                      title={t(`inspector.option.plcSignalType.${c.signalType}`)}
                    >
                      {SignalShort[c.signalType]}
                    </td>
                    <td className="terminals">
                      <CommitInput
                        testId="plc-channel-terminals"
                        label={`${t('plc.column.terminals')} ${c.name}`}
                        value={formatTerminals(c.terminals)}
                        onCommit={(text) => {
                          patch(c.id, { terminals: parseTerminals(text) });
                        }}
                      />
                    </td>
                    <td
                      className={conflict ? 'conflict' : undefined}
                      title={conflict ? t('commandErrors.plc.addressConflict') : undefined}
                    >
                      <CommitInput
                        testId="plc-channel-address"
                        label={`${t('plc.column.address')} ${c.name}`}
                        value={formatPlcAddress(c.signalType, c.address, style)}
                        maxLength={16}
                        onCommit={(text) => {
                          setAddress(c, text);
                        }}
                      />
                    </td>
                    <td>
                      <CommitInput
                        testId="plc-channel-tag"
                        label={`${t('plc.column.tagName')} ${c.name}`}
                        value={c.tagName}
                        maxLength={128}
                        onCommit={(text) => {
                          patch(c.id, { tagName: text.trim() });
                        }}
                      />
                    </td>
                    <td>
                      <CommitInput
                        testId="plc-channel-comment"
                        label={`${t('plc.column.comment')} ${c.name}`}
                        value={c.comment}
                        maxLength={200}
                        onCommit={(text) => {
                          patch(c.id, { comment: text.trim() });
                        }}
                      />
                      {c.comment === '' && found !== undefined && found.effectiveComment !== '' ? (
                        <span className="hint derived" data-testid="plc-channel-derived">
                          {found.effectiveComment}
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <CommitInput
                        testId="plc-channel-signal"
                        label={`${t('plc.column.signal')} ${c.name}`}
                        value={c.signal}
                        maxLength={200}
                        onCommit={(text) => {
                          patch(c.id, { signal: text.trim() });
                        }}
                      />
                    </td>
                    <td data-testid="plc-channel-device">
                      {found === undefined || found.status === 'reserve' ? (
                        <span className="hint">{t('plc.window.reserve')}</span>
                      ) : found.fieldDevices.length > 0 ? (
                        deviceNames(found.fieldDevices.map((d) => d.deviceId))
                      ) : found.mismatchedDevices.length > 0 ? (
                        <span className="plc-issue confirm">
                          {t('plc.window.mismatch', {
                            devices: deviceNames(found.mismatchedDevices.map((d) => d.deviceId)),
                          })}
                        </span>
                      ) : (
                        <span className="hint">
                          {t(
                            found.status === 'connected'
                              ? 'plc.window.noDevice'
                              : 'plc.window.noWire',
                          )}
                        </span>
                      )}
                    </td>
                    <td data-testid="plc-channel-pages">
                      {(found?.representations ?? []).map((r) => (
                        <button
                          type="button"
                          key={r.objectId}
                          className="link"
                          data-testid="plc-reveal"
                          title={t('strips.reveal')}
                          onClick={() => {
                            props.onReveal(r.pageId, r.objectId);
                          }}
                        >
                          {pageLabels.get(r.pageId) ?? ''}
                        </button>
                      ))}
                    </td>
                    <td className="narrow">
                      <button
                        type="button"
                        className="icon"
                        data-testid="plc-channel-delete"
                        aria-label={t('plc.window.deleteChannel', { name: c.name })}
                        title={t('plc.window.deleteChannel', { name: c.name })}
                        onClick={() => {
                          if (state.getPlcChannelUsage(c.id).length > 0) setConfirm({ channel: c });
                          else run(deleteChannels([c.id]));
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
          <p className="hint">{t('plc.window.keyboardHint')}</p>
        </>
      )}

      <div className="row wrap">
        <select
          data-testid="plc-add-type"
          aria-label={t('plc.column.type')}
          value={signalType}
          onChange={(e) => {
            setAddType(e.target.value as PlcSignalType);
          }}
        >
          {PlcSignalTypes.map((type) => (
            <option key={type} value={type}>
              {t(`inspector.option.plcSignalType.${type}`)}
            </option>
          ))}
        </select>
        <button
          type="button"
          data-testid="plc-add-channel"
          onClick={() => {
            run(addChannels(module.id, [newChannelInput(channels, signalType)]));
          }}
        >
          {t('plc.window.addChannel')}
        </button>
        <span className="spacer" />
        <button
          type="button"
          data-testid="plc-module-delete"
          onClick={() => {
            setConfirm('module');
          }}
        >
          {t('plc.window.deleteModule')}
        </button>
      </div>

      {confirm === null ? null : confirm === 'module' ? (
        <Modal
          title={t('plc.window.deleteModule')}
          testId="plc-delete-module"
          onClose={() => {
            setConfirm(null);
          }}
        >
          <p>
            {t('plc.window.deleteModuleMessage', {
              name: designation,
              count: representations,
            })}
          </p>
          <button
            type="button"
            data-testid="plc-delete-keep"
            onClick={() => {
              setConfirm(null);
              run(deleteModule(module.id, { keepDevice: true }));
            }}
          >
            {t('plc.window.deleteKeep')}
          </button>
          <button
            type="button"
            data-testid="plc-delete-all"
            onClick={() => {
              setConfirm(null);
              run(deleteModule(module.id, { keepDevice: false }));
            }}
          >
            {t('plc.window.deleteAll')}
          </button>
        </Modal>
      ) : (
        <Modal
          title={t('plc.window.deleteChannel', { name: confirm.channel.name })}
          testId="plc-delete-channel"
          onClose={() => {
            setConfirm(null);
          }}
          onSubmit={() => {
            setConfirm(null);
            run(deleteChannels([confirm.channel.id]));
          }}
          submitLabel={t('plc.window.delete')}
        >
          <p data-testid="plc-delete-channel-message">
            {sharedChannels(state, confirm.channel.id).length === 0
              ? t('plc.window.deleteChannelMessage')
              : t('plc.window.deleteSharedChannelMessage', {
                  names: sharedChannels(state, confirm.channel.id)
                    .map((c) => c.name)
                    .join(', '),
                })}
          </p>
        </Modal>
      )}
    </>
  );
}

/** Erstes vergebenes Byte eines Bereichs (Vorbelegung von „Adressen vergeben“). */
function channelStart(channels: readonly PlcChannel[], area: 'input' | 'output'): number | null {
  const bytes = channels
    .filter((c) => PlcSignalTypeInfo[c.signalType].area === area && c.address !== null)
    .map((c) => c.address?.byte ?? 0);
  return bytes.length === 0 ? null : Math.min(...bytes);
}
