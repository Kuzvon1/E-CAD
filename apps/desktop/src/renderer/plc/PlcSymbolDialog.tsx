import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatPlcAddress, resolvePlcSlots } from '@ecad/core';
import {
  PlcPlacementIssueLevels,
  type DocumentState,
  type EcadError,
  type EntityId,
  type NewOwnerDeviceInput,
  type PlcChannel,
  type SymbolDefinition,
} from '@ecad/core/contracts';
import type { PlcPlacement } from '../editor/plcPlacement';
import { Field, Modal } from '../ui/Modal';
import { NewModuleDialog, type PlcTransaction } from './NewModuleDialog';
import {
  fittingChannels,
  isChannelSymbol,
  isOccupied,
  moduleChoices,
  preferredModule,
  selectChannels,
} from './plcWindowLogic';

export interface PlcSymbolDialogProps {
  readonly state: DocumentState;
  readonly definition: SymbolDefinition;
  readonly language: 'de' | 'en';
  /** `place`: Symbol platzieren; `assign`: vorhandenes Symbol zuordnen. */
  readonly mode: 'place' | 'assign';
  /** Vorhandene Darstellung beim Zuordnen (zählt nicht als Belegung). */
  readonly objectId?: EntityId | undefined;
  readonly initialModuleId?: EntityId | null | undefined;
  readonly initialChannelId?: EntityId | null | undefined;
  readonly newDevice: NewOwnerDeviceInput;
  readonly transaction: PlcTransaction;
  readonly describe: (error: EcadError) => string;
  /** Liefert eine Fehlermeldung, wenn die Zuordnung scheitert. */
  readonly onConfirm: (plc: PlcPlacement) => EcadError | null;
  /** `place`: ohne Zuordnung platzieren; `assign`: Zuordnung lösen (fehlt, wenn keine da ist). */
  readonly onWithout?: (() => void) | undefined;
  /** Hinweis über den Feldern, z. B. eine andere Symbolfassung im Projekt (M12). */
  readonly note?: string | undefined;
  readonly onClose: () => void;
}

/** Baugruppe und Kanal eines SPS-Symbols wählen, mit den Hinweisen aus `checkPlcPlacement`. */
export function PlcSymbolDialog(props: PlcSymbolDialogProps) {
  const { state, definition, mode } = props;
  const { t } = useTranslation();
  const modules = moduleChoices(state);
  const [moduleId, setModuleId] = useState<EntityId | null>(() =>
    preferredModule(state, definition, modules, props.initialModuleId ?? null),
  );
  const [first, setFirst] = useState<EntityId | null>(props.initialChannelId ?? null);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const channelSymbol = isChannelSymbol(definition);
  const slotCount = resolvePlcSlots(definition).length;
  const style = state.settings.plc.addressStyle;

  const channelText = (c: PlcChannel): string =>
    [c.name, formatPlcAddress(c.signalType, c.address, style), c.tagName]
      .filter((x) => x !== '')
      .join(' · ');

  const selection =
    moduleId === null || !channelSymbol
      ? null
      : selectChannels(state, definition, moduleId, first, props.objectId);
  const fitting = moduleId === null ? [] : fittingChannels(state, definition, moduleId);
  const resolved = selection?.channelIds ?? [];
  const confirmKey = resolved.join(',');
  const needsConfirm = selection?.needsConfirm === true;
  const ready =
    moduleId !== null &&
    (selection === null || (!selection.blocked && (!needsConfirm || confirmed === confirmKey)));

  const submit = (): void => {
    if (!ready) return;
    const failure = props.onConfirm({
      moduleId,
      channels: selection?.target ?? [],
      allowOccupied: needsConfirm,
    });
    setError(failure === null ? null : props.describe(failure));
  };

  // Jeder Hinweis nur einmal, auch wenn er mehrere Kanäle betrifft
  const codes = [...new Set((selection?.issues ?? []).map((i) => i.code))];

  return (
    <>
      <Modal
        title={t(mode === 'place' ? 'plc.place.title' : 'plc.assign.title')}
        testId="plc-symbol-dialog"
        onClose={props.onClose}
        onSubmit={submit}
        submitLabel={t(mode === 'place' ? 'plc.place.ok' : 'plc.assign.ok')}
        submitDisabled={!ready}
        error={error}
      >
        <p className="plc-symbol-name">{definition.name[props.language]}</p>
        {props.note === undefined ? null : (
          <p className="hint" data-testid="plc-symbol-note">
            {props.note}
          </p>
        )}
        {modules.length === 0 ? (
          <p data-testid="plc-no-module">{t('plc.place.noModule')}</p>
        ) : (
          <Field label={t('plc.field.module')}>
            <select
              autoFocus
              data-testid="plc-symbol-module"
              value={moduleId ?? ''}
              onChange={(e) => {
                setModuleId(e.target.value);
                setFirst(null);
              }}
            >
              {modules.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </Field>
        )}
        {moduleId !== null && channelSymbol && fitting.length > 0 ? (
          <Field label={t(slotCount === 1 ? 'plc.field.channel' : 'plc.field.firstChannel')}>
            <select
              data-testid="plc-symbol-channel"
              value={first ?? resolved[0] ?? ''}
              onChange={(e) => {
                setFirst(e.target.value === '' ? null : e.target.value);
              }}
            >
              {first === null && resolved.length === 0 ? (
                <option value="">{t('plc.place.chooseChannel')}</option>
              ) : null}
              {fitting.map((c) => (
                <option key={c.id} value={c.id}>
                  {isOccupied(state, c.id, props.objectId)
                    ? t('plc.place.occupiedOption', { channel: channelText(c) })
                    : channelText(c)}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {slotCount > 1 && resolved.length > 0 ? (
          <p className="hint" data-testid="plc-symbol-resolved">
            {t('plc.place.channels', {
              names: resolved.map((id) => state.plcChannels.get(id)?.name ?? '').join(', '),
            })}
          </p>
        ) : null}
        {codes.map((code) => (
          <p
            key={code}
            className={`plc-issue ${PlcPlacementIssueLevels[code]}`}
            data-testid="plc-symbol-issue"
            data-code={code}
          >
            {t(`commandErrors.plc.${code}`)}
          </p>
        ))}
        {needsConfirm ? (
          <label className="radio-row">
            <input
              type="checkbox"
              data-testid="plc-symbol-confirm"
              checked={confirmed === confirmKey}
              onChange={(e) => {
                setConfirmed(e.target.checked ? confirmKey : null);
              }}
            />
            {t('plc.place.confirmOccupied')}
          </label>
        ) : null}
        {mode === 'place' && channelSymbol && modules.length > 0 ? (
          <p className="hint">{t('plc.place.repeatHint')}</p>
        ) : null}
        <div className="row wrap">
          <button
            type="button"
            data-testid="plc-symbol-new-module"
            onClick={() => {
              setCreating(true);
            }}
          >
            {t('plc.newModule.open')}
          </button>
          {props.onWithout === undefined ? null : (
            <button type="button" data-testid="plc-symbol-without" onClick={props.onWithout}>
              {t(mode === 'place' ? 'plc.place.loose' : 'plc.assign.release')}
            </button>
          )}
        </div>
      </Modal>
      {creating ? (
        <NewModuleDialog
          state={state}
          definition={channelSymbol ? definition : null}
          newDevice={props.newDevice}
          transaction={props.transaction}
          describe={props.describe}
          onCreated={(id) => {
            setCreating(false);
            setModuleId(id);
            setFirst(null);
          }}
          onClose={() => {
            setCreating(false);
          }}
        />
      ) : null}
    </>
  );
}
