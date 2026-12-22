import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createdEntityIds,
  createModule,
  createPropertyEditCommand,
  createStation,
  ok,
  PlcModulePresets,
  resolvePlcSlots,
} from '@ecad/core';
import type {
  ChangeSet,
  Command,
  DocumentState,
  EcadError,
  EcadResult,
  EntityId,
  NewOwnerDeviceInput,
  SymbolDefinition,
} from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';
import {
  areasOf,
  nextFreeByte,
  nextName,
  nextSlot,
  parseStartBytes,
  presetsFor,
} from './plcWindowLogic';

/** Mehrere Befehle als EIN Undo-Schritt (`runSteps` aus editor/stripPlacement). */
export type PlcTransaction = (
  labelKey: string,
  steps: (execute: (command: Command) => EcadResult<ChangeSet>) => EcadResult<void>,
) => EcadResult<ChangeSet>;

export interface NewModuleDialogProps {
  readonly state: DocumentState;
  /** Beim Platzieren: nur Vorlagen, deren Kanäle zum Symbol passen. */
  readonly definition: SymbolDefinition | null;
  readonly newDevice: NewOwnerDeviceInput;
  readonly initialStationId?: EntityId | null | undefined;
  readonly transaction: PlcTransaction;
  readonly describe: (error: EcadError) => string;
  readonly onCreated: (moduleId: EntityId) => void;
  readonly onClose: () => void;
}

const NewStation = 'new';

/** „Neue Baugruppe“: Vorlage, Station, Steckplatz, Startadresse. */
export function NewModuleDialog(props: NewModuleDialogProps) {
  const { state } = props;
  const { t } = useTranslation();
  const fitting = presetsFor(props.definition);
  // Passt keine Vorlage (z. B. Wechslerkontakt), alle anbieten und auf die Kanaltabelle verweisen
  const presets = fitting.length === 0 ? PlcModulePresets : fitting;
  const [presetKey, setPresetKey] = useState(() => {
    const type =
      props.definition === null ? undefined : resolvePlcSlots(props.definition)[0]?.signalType;
    const sameType = presets.find((p) => p.channels.some((c) => c.signalType === type));
    return (sameType ?? presets.find((p) => p.key === 'di8') ?? presets[0])?.key ?? '';
  });
  const preset = presets.find((p) => p.key === presetKey) ?? presets[0];
  const stations = [...state.plcStations.values()].sort((a, b) => a.name.localeCompare(b.name));
  const [station, setStation] = useState<string>(
    () => props.initialStationId ?? stations[0]?.id ?? NewStation,
  );
  const [stationName, setStationName] = useState(() =>
    nextName(
      'SPS',
      stations.map((s) => s.name),
    ),
  );
  const stationId = station === NewStation || station === '' ? null : station;
  const [slot, setSlot] = useState<string | null>(null);
  const [rack, setRack] = useState('0');
  const [designation, setDesignation] = useState('');
  const [description, setDescription] = useState('');
  const [inputByte, setInputByte] = useState<string | null>(null);
  const [outputByte, setOutputByte] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const areas = preset === undefined ? [] : areasOf(preset.channels);
  const slotText = slot ?? String(nextSlot(state, stationId));
  // Neue Station: eigener, noch leerer Adressraum
  const suggestion = (area: 'input' | 'output'): string =>
    String(nextFreeByte(state, stationId, area));
  const inputText = inputByte ?? suggestion('input');
  const outputText = outputByte ?? suggestion('output');

  const submit = (): void => {
    if (preset === undefined) return;
    const startBytes = parseStartBytes(
      areas.includes('input') ? inputText : '',
      areas.includes('output') ? outputText : '',
    );
    if (startBytes === null) {
      setError(t('plc.newModule.invalidByte'));
      return;
    }
    const rackNumber = Number(rack.trim());
    const slotNumber = Number(slotText.trim());
    if (![rackNumber, slotNumber].every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      setError(t('plc.newModule.invalidSlot'));
      return;
    }
    let moduleId = null as EntityId | null;
    const done = props.transaction('commands.createPlcModule', (execute) => {
      let targetStation = stationId;
      if (station === NewStation) {
        const created = execute(
          createStation({ name: stationName.trim(), description: '', controllerId: null }),
        );
        if (!created.ok) return created;
        targetStation = createdEntityIds(created.value, 'plcStation')[0] ?? null;
      }
      const created = execute(
        createModule({
          device: { ...props.newDevice, description: description.trim() },
          stationId: targetStation,
          rack: rackNumber,
          slot: slotNumber,
          typeLabel: preset.typeLabel,
          channels: preset.channels,
          startBytes,
        }),
      );
      if (!created.ok) return created;
      moduleId = createdEntityIds(created.value, 'plcModule')[0] ?? null;
      const deviceId = createdEntityIds(created.value, 'device')[0];
      if (designation.trim() !== '' && deviceId !== undefined) {
        const rename = createPropertyEditCommand({ type: 'device', id: deviceId }, [
          { key: 'device.designation', value: designation.trim() },
        ]);
        if (!rename.ok) return rename;
        const renamed = execute(rename.value);
        if (!renamed.ok) return renamed;
      }
      return ok(undefined);
    });
    if (!done.ok) {
      setError(props.describe(done.error));
      return;
    }
    if (moduleId !== null) props.onCreated(moduleId);
  };

  return (
    <Modal
      title={t('plc.newModule.title')}
      testId="plc-new-module"
      onClose={props.onClose}
      onSubmit={submit}
      submitLabel={t('plc.newModule.create')}
      error={error}
    >
      {fitting.length === 0 ? (
        <p className="hint" data-testid="plc-new-module-no-preset">
          {t('plc.newModule.noPreset')}
        </p>
      ) : null}
      <Field label={t('plc.newModule.preset')}>
        <select
          autoFocus
          data-testid="plc-new-module-preset"
          value={preset?.key ?? ''}
          onChange={(e) => {
            setPresetKey(e.target.value);
          }}
        >
          {presets.map((p) => (
            <option key={p.key} value={p.key}>
              {t(`plc.presets.${p.key}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('plc.field.station')}>
        <select
          data-testid="plc-new-module-station"
          value={station}
          onChange={(e) => {
            setStation(e.target.value);
          }}
        >
          {stations.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
          <option value={NewStation}>{t('plc.newModule.newStation')}</option>
          <option value="">{t('plc.noStation')}</option>
        </select>
      </Field>
      {station === NewStation ? (
        <Field label={t('plc.newModule.stationName')}>
          <input
            data-testid="plc-new-module-station-name"
            value={stationName}
            maxLength={64}
            onChange={(e) => {
              setStationName(e.target.value);
            }}
          />
        </Field>
      ) : null}
      <div className="plc-pair">
        <Field label={t('plc.field.rack')}>
          <input
            data-testid="plc-new-module-rack"
            inputMode="numeric"
            value={rack}
            onChange={(e) => {
              setRack(e.target.value);
            }}
          />
        </Field>
        <Field label={t('plc.field.slot')}>
          <input
            data-testid="plc-new-module-slot"
            inputMode="numeric"
            value={slotText}
            onChange={(e) => {
              setSlot(e.target.value);
            }}
          />
        </Field>
      </div>
      <div className="plc-pair">
        <Field label={t('plc.field.designation')}>
          <input
            data-testid="plc-new-module-designation"
            value={designation}
            placeholder={t('plc.newModule.automatic')}
            onChange={(e) => {
              setDesignation(e.target.value);
            }}
          />
        </Field>
        <Field label={t('plc.field.functionText')}>
          <input
            data-testid="plc-new-module-description"
            value={description}
            maxLength={200}
            onChange={(e) => {
              setDescription(e.target.value);
            }}
          />
        </Field>
      </div>
      {areas.length === 0 ? null : (
        <div className="plc-pair">
          {areas.includes('input') ? (
            <Field label={t('plc.field.startInput')}>
              <input
                data-testid="plc-new-module-input-byte"
                inputMode="numeric"
                value={inputText}
                onChange={(e) => {
                  setInputByte(e.target.value);
                }}
              />
            </Field>
          ) : null}
          {areas.includes('output') ? (
            <Field label={t('plc.field.startOutput')}>
              <input
                data-testid="plc-new-module-output-byte"
                inputMode="numeric"
                value={outputText}
                onChange={(e) => {
                  setOutputByte(e.target.value);
                }}
              />
            </Field>
          ) : null}
        </div>
      )}
      {areas.length === 0 ? null : <p className="hint">{t('plc.newModule.startHint')}</p>}
    </Modal>
  );
}
