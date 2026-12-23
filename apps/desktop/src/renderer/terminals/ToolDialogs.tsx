import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  adoptLooseTerminals,
  createStateDesignationFormatter,
  createStrip,
  createdEntityIds,
  listStripDevices,
  naturalCompareDesignation,
  proposeStripEntryName,
  resolveStripSlots,
  setWireCore,
} from '@ecad/core';
import {
  CoreAssignmentStrategies,
  type ChangeSet,
  type Command,
  type CoreAssignmentStrategy,
  type DocumentState,
  type EcadError,
  type EcadResult,
  type EntityId,
  type NewOwnerDeviceInput,
  type StripKind,
  type SymbolDefinition,
  type SymbolSource,
} from '@ecad/core/contracts';
import type { CatalogStore } from '../symbols/CatalogStore';
import { Field, Modal } from '../ui/Modal';
import type { CableLineRequest } from '../editor/cableLineTool';
import type { PlacementRequest } from '../editor/EditorController';
import { cableTypeChoices, resolveCableTypeChoice } from './cableWindowLogic';

/** Leistenart eines Klemmen-/Stecker-Symbols (`null` = kein Leistensymbol). */
export function stripKindOf(definition: SymbolDefinition): StripKind | null {
  const slots = resolveStripSlots(definition);
  if (slots.length === 0) return null;
  return slots[0]?.kind === 'pin' ? 'connector' : 'terminalStrip';
}

interface SymbolChoice {
  readonly id: string;
  readonly label: string;
  readonly kind: StripKind;
  readonly source: SymbolSource;
}

/**
 * Klemmen-/Stecker-Symbole: Projektsymbole und Bibliothekssymbole (ohne Doppelte). Einpolige Symbole des
 * Übersichtsplans gehören zu keiner Leiste und fehlen (M11).
 */
export function stripSymbolChoices(
  state: DocumentState,
  catalog: CatalogStore['catalog'],
  language: 'de' | 'en',
): SymbolChoice[] {
  const result: SymbolChoice[] = [];
  const seen = new Set<string>();
  for (const ps of state.projectSymbols.values()) {
    const kind = stripKindOf(ps.definition);
    if (kind === null || ps.definition.representation === 'singleLine') continue;
    seen.add(`${ps.libraryId}/${ps.definition.key}`);
    result.push({
      id: `project:${ps.id}`,
      label: ps.definition.name[language],
      kind,
      source: { type: 'project', projectSymbolId: ps.id },
    });
  }
  for (const lib of catalog.libraries()) {
    for (const def of catalog.symbols(lib.libraryId, null, { recursive: true, language })) {
      const kind = stripKindOf(def);
      if (kind === null || def.representation === 'singleLine') continue;
      if (seen.has(`${lib.libraryId}/${def.key}`)) continue;
      result.push({
        id: `library:${lib.libraryId}/${def.key}`,
        label: def.name[language],
        kind,
        source: {
          type: 'library',
          libraryId: lib.libraryId,
          libraryVersion: lib.version,
          connectionGrid: lib.connectionGrid,
          definition: def,
        },
      });
    }
  }
  return result;
}

/** Leisten einer Art, sortiert nach BMK. */
function stripsOfKind(
  state: DocumentState,
  kind: StripKind | null,
): { readonly id: EntityId; readonly label: string }[] {
  const format = createStateDesignationFormatter(state);
  return listStripDevices(state)
    .filter((s) => kind === null || s.strip.kind === kind)
    .map((s) => ({ id: s.strip.id, label: format(s.device) }))
    .sort((a, b) => naturalCompareDesignation(a.label, b.label));
}

export interface PlaceTerminalDialogProps {
  readonly state: DocumentState;
  readonly catalog: CatalogStore['catalog'];
  readonly language: 'de' | 'en';
  readonly newDevice: NewOwnerDeviceInput;
  readonly onSubmit: (request: PlacementRequest) => void;
  readonly onClose: () => void;
}

/** „Klemme/Stecker platzieren“: Symbol, Leiste (vorhanden oder neu), Klemmentyp; Vorschau des nächsten Namens. */
export function PlaceTerminalDialog(props: PlaceTerminalDialogProps) {
  const { state, language } = props;
  const { t } = useTranslation();
  const symbols = useMemo(
    () => stripSymbolChoices(state, props.catalog, language),
    [state, props.catalog, language],
  );
  const [symbolId, setSymbolId] = useState(
    () => symbols.find((s) => s.id.endsWith('/terminal'))?.id ?? symbols[0]?.id ?? '',
  );
  const symbol = symbols.find((s) => s.id === symbolId) ?? symbols[0];
  const strips = stripsOfKind(state, symbol?.kind ?? null);
  const [stripId, setStripId] = useState<string>('');
  const chosenStrip = strips.some((s) => s.id === stripId) ? stripId : '';
  const [typeId, setTypeId] = useState('');
  const types = [...state.terminalTypes.values()].sort((a, b) =>
    naturalCompareDesignation(a.name, b.name),
  );
  const entries =
    chosenStrip === ''
      ? []
      : state
          .getStripEntryIds(chosenStrip)
          .map((id) => state.stripEntries.get(id))
          .filter((e) => e !== undefined);
  const entryKind = symbol?.kind === 'connector' ? 'pin' : 'terminal';
  const nextName = proposeStripEntryName(
    entries,
    entryKind,
    state.settings.terminals.entryNumbering,
  );

  const submit = (): void => {
    if (symbol === undefined) return;
    props.onSubmit({
      source: symbol.source,
      device: 'auto',
      strip: {
        target:
          chosenStrip === ''
            ? { type: 'new', kind: symbol.kind, device: props.newDevice }
            : { type: 'existing', stripId: chosenStrip },
        terminalTypeId: entryKind === 'terminal' && typeId !== '' ? typeId : null,
      },
    });
  };

  return (
    <Modal
      title={t('placeTerminal.title')}
      testId="place-terminal-dialog"
      onClose={props.onClose}
      onSubmit={symbol === undefined ? undefined : submit}
      submitLabel={t('placeTerminal.submit')}
    >
      <Field label={t('placeTerminal.symbol')}>
        <select
          data-testid="place-terminal-symbol"
          value={symbol?.id ?? ''}
          onChange={(e) => {
            setSymbolId(e.target.value);
          }}
        >
          {symbols.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('placeTerminal.strip')}>
        <select
          data-testid="place-terminal-strip"
          value={chosenStrip}
          onChange={(e) => {
            setStripId(e.target.value);
          }}
        >
          <option value="">
            {symbol?.kind === 'connector'
              ? t('placeTerminal.newConnector')
              : t('placeTerminal.newStrip')}
          </option>
          {strips.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </Field>
      {entryKind === 'terminal' ? (
        <Field label={t('placeTerminal.type')}>
          <select
            data-testid="place-terminal-type"
            value={typeId}
            onChange={(e) => {
              setTypeId(e.target.value);
            }}
          >
            <option value="">{t('strips.noType')}</option>
            {types.map((type) => (
              <option key={type.id} value={type.id}>
                {type.name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <p className="hint" data-testid="place-terminal-next">
        {t('placeTerminal.next', { name: nextName })}
      </p>
    </Modal>
  );
}

export interface CableDefinitionDialogProps {
  readonly state: DocumentState;
  readonly newDevice: NewOwnerDeviceInput;
  readonly executeResult: (command: Command) => EcadResult<ChangeSet>;
  readonly describe: (error: EcadError) => string;
  readonly onSubmit: (request: CableLineRequest) => void;
  readonly onClose: () => void;
}

/** Vor dem Werkzeug „Kabeldefinitionslinie“: vorhandenes Kabel oder neues (Typ/Vorlage), Strategie. */
export function CableDefinitionDialog(props: CableDefinitionDialogProps) {
  const { state } = props;
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const cables = useMemo(() => {
    const format = createStateDesignationFormatter(state);
    return [...state.cables.values()]
      .map((c) => {
        const device = state.devices.get(c.deviceId);
        return { id: c.id, label: device === undefined ? '' : format(device) };
      })
      .sort((a, b) => naturalCompareDesignation(a.label, b.label));
  }, [state]);
  const choices = useMemo(() => cableTypeChoices(state), [state]);
  const [cable, setCable] = useState('');
  const [type, setType] = useState(choices[0]?.value ?? '');
  const [strategy, setStrategy] = useState<CoreAssignmentStrategy>('byColor');

  const submit = (): void => {
    if (cable !== '') {
      props.onSubmit({ cable: { type: 'existing', cableId: cable }, strategy });
      return;
    }
    const resolved = resolveCableTypeChoice(type, props.executeResult);
    if (!resolved.ok) {
      setError(props.describe(resolved.error));
      return;
    }
    props.onSubmit({
      cable: { type: 'new', device: props.newDevice, cableTypeId: resolved.cableTypeId },
      strategy,
    });
  };

  return (
    <Modal
      title={t('cableDefinition.title')}
      testId="cable-definition-dialog"
      onClose={props.onClose}
      onSubmit={submit}
      submitLabel={t('cableDefinition.submit')}
      error={error}
    >
      <Field label={t('cableDefinition.cable')}>
        <select
          data-testid="cable-definition-cable"
          value={cable}
          onChange={(e) => {
            setCable(e.target.value);
          }}
        >
          <option value="">{t('cableDefinition.newCable')}</option>
          {cables.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </Field>
      {cable === '' ? (
        <Field label={t('cables.type')}>
          <select
            data-testid="cable-definition-type"
            value={type}
            onChange={(e) => {
              setType(e.target.value);
            }}
          >
            <option value="">{t('cables.noType')}</option>
            {choices.map((c) => (
              <option key={c.value} value={c.value} data-label={c.label}>
                {c.preset ? t('cables.presetOption', { name: c.label }) : c.label}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <StrategyField value={strategy} onChange={setStrategy} />
      <p className="hint">{t('cableDefinition.hint')}</p>
    </Modal>
  );
}

function StrategyField(props: {
  readonly value: CoreAssignmentStrategy;
  readonly onChange: (value: CoreAssignmentStrategy) => void;
}) {
  const { t } = useTranslation();
  return (
    <Field label={t('cables.strategy')}>
      <select
        data-testid="cable-strategy"
        value={props.value}
        onChange={(e) => {
          props.onChange(e.target.value as CoreAssignmentStrategy);
        }}
      >
        {CoreAssignmentStrategies.map((s) => (
          <option key={s} value={s}>
            {t(`cables.strategyOption.${s}`)}
          </option>
        ))}
      </select>
    </Field>
  );
}

export interface AssignCoresDialogProps {
  readonly state: DocumentState;
  readonly wireIds: readonly EntityId[];
  /** Ordnet zu (`assignCores`) – Ergebnis: Anzahl zugeordneter Leitungen oder Fehler. */
  readonly onAssign: (cableId: EntityId, strategy: CoreAssignmentStrategy) => EcadError | null;
  /** Mehrere Befehle als ein Undo-Schritt. */
  readonly executeAll: (labelKey: string, commands: readonly Command[]) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
}

/** „Adern zuordnen“ für die gewählten Leitungen (nach Reihenfolge oder Farbe) bzw. Zuordnung lösen. */
export function AssignCoresDialog(props: AssignCoresDialogProps) {
  const { state } = props;
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const cables = useMemo(() => {
    const format = createStateDesignationFormatter(state);
    return [...state.cables.values()]
      .map((c) => {
        const device = state.devices.get(c.deviceId);
        return { id: c.id, label: device === undefined ? '' : format(device) };
      })
      .sort((a, b) => naturalCompareDesignation(a.label, b.label));
  }, [state]);
  const [cable, setCable] = useState(cables[0]?.id ?? '');
  const [strategy, setStrategy] = useState<CoreAssignmentStrategy>('byColor');
  const assigned = props.wireIds.filter((id) => {
    const wire = state.pageObjects.get(id);
    return wire?.kind === 'wire' && wire.cableCoreId !== undefined;
  });

  return (
    <Modal
      title={t('assignCores.title')}
      testId="assign-cores-dialog"
      onClose={props.onClose}
      onSubmit={
        cable === ''
          ? undefined
          : () => {
              const failure = props.onAssign(cable, strategy);
              if (failure !== null) setError(props.describe(failure));
            }
      }
      submitLabel={t('assignCores.submit')}
      error={error}
    >
      <p>{t('assignCores.wires', { count: props.wireIds.length })}</p>
      {cables.length === 0 ? (
        <p className="hint">{t('assignCores.noCables')}</p>
      ) : (
        <>
          <Field label={t('cableDefinition.cable')}>
            <select
              data-testid="assign-cores-cable"
              value={cable}
              onChange={(e) => {
                setCable(e.target.value);
              }}
            >
              {cables.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
          <StrategyField value={strategy} onChange={setStrategy} />
        </>
      )}
      {assigned.length > 0 ? (
        <button
          type="button"
          data-testid="assign-cores-clear"
          onClick={() => {
            const failure = props.executeAll(
              'commands.clearWireCore',
              assigned.map((id) => setWireCore(id, null)),
            );
            if (failure !== null) setError(props.describe(failure));
            else props.onClose();
          }}
        >
          {t('assignCores.clear', { count: assigned.length })}
        </button>
      ) : null}
    </Modal>
  );
}

export interface AdoptTerminalsDialogProps {
  readonly state: DocumentState;
  readonly objectIds: readonly EntityId[];
  readonly newDevice: NewOwnerDeviceInput;
  /** Schritte als ein Undo-Schritt; liefert das ChangeSet des ersten Schritts für neue IDs. */
  readonly runSteps: (
    labelKey: string,
    steps: readonly ((previous: ChangeSet | null) => Command)[],
  ) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
}

/** „In Klemmenleiste übernehmen“: lose Klemmensymbole einer vorhandenen oder neuen Leiste zuordnen. */
export function AdoptTerminalsDialog(props: AdoptTerminalsDialogProps) {
  const { state } = props;
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const strips = stripsOfKind(state, 'terminalStrip');
  const [stripId, setStripId] = useState('');
  const chosen = strips.some((s) => s.id === stripId) ? stripId : '';

  const submit = (): void => {
    const failure =
      chosen === ''
        ? props.runSteps('commands.adoptLooseTerminals', [
            () => createStrip({ kind: 'terminalStrip', device: props.newDevice }),
            (previous) =>
              adoptLooseTerminals(
                props.objectIds,
                previous === null ? '' : (createdEntityIds(previous, 'terminalStrip')[0] ?? ''),
              ),
          ])
        : props.runSteps('commands.adoptLooseTerminals', [
            () => adoptLooseTerminals(props.objectIds, chosen),
          ]);
    if (failure !== null) setError(props.describe(failure));
    else props.onClose();
  };

  return (
    <Modal
      title={t('adoptTerminals.title')}
      testId="adopt-terminals-dialog"
      onClose={props.onClose}
      onSubmit={submit}
      submitLabel={t('adoptTerminals.submit')}
      error={error}
    >
      <p>{t('adoptTerminals.count', { count: props.objectIds.length })}</p>
      <Field label={t('placeTerminal.strip')}>
        <select
          data-testid="adopt-terminals-strip"
          value={chosen}
          onChange={(e) => {
            setStripId(e.target.value);
          }}
        >
          <option value="">{t('placeTerminal.newStrip')}</option>
          {strips.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </Field>
    </Modal>
  );
}
