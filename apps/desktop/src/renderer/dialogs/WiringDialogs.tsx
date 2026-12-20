import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createPotential, deletePotentials, updatePotential } from '@ecad/core';
import {
  ConnectorLimits,
  PotentialLimits,
  PotentialPresets,
  PotentialTypes,
  type Command,
  type DocumentState,
  type EcadError,
  type EntityId,
  type PotentialAssignment,
  type PotentialDefinition,
  type PotentialType,
} from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';
import { WireColorChoices, crossSectionChoices, formatCrossSection } from '../panels/wireValues';

const namePattern = new RegExp(PotentialLimits.namePattern, 'u');
const continuationPattern = new RegExp(ConnectorLimits.namePattern, 'u');

function sortedPotentials(state: DocumentState): PotentialDefinition[] {
  return [...state.potentials.values()].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true }),
  );
}

/** Leere Definition für „eigenes Potenzial“. */
function blankDefinition(name: string, type: PotentialType): Omit<PotentialDefinition, 'id'> {
  return {
    name,
    type,
    voltage: '',
    description: '',
    defaultColor: null,
    defaultCrossSection: null,
  };
}

export interface PotentialChoiceDialogProps {
  readonly state: DocumentState;
  readonly onCancel: () => void;
  readonly onChoose: (assignment: PotentialAssignment) => void;
}

/**
 * Potenzial für das Werkzeug „Potenzialverbinder“: vorhandene Definition, Vorlage (L1, L2, L3, N, PE,
 * 24V, 0V; wird beim ersten Setzen angelegt) oder eigenes Potenzial.
 */
export function PotentialChoiceDialog({ state, onCancel, onChoose }: PotentialChoiceDialogProps) {
  const { t } = useTranslation();
  const existing = useMemo(() => sortedPotentials(state), [state]);
  const presets = useMemo(
    () => PotentialPresets.filter((p) => !existing.some((e) => e.name === p.name)),
    [existing],
  );
  const initial =
    existing[0] !== undefined
      ? `existing:${existing[0].id}`
      : presets[0] !== undefined
        ? `preset:${presets[0].name}`
        : 'custom';
  const [choice, setChoice] = useState(initial);
  const [name, setName] = useState('');
  const [type, setType] = useState<PotentialType>('other');
  const [error, setError] = useState<string | null>(null);

  const submit = (): void => {
    if (choice.startsWith('existing:')) {
      onChoose({ type: 'existing', potentialId: choice.slice('existing:'.length) });
      return;
    }
    if (choice.startsWith('preset:')) {
      const preset = presets.find((p) => p.name === choice.slice('preset:'.length));
      if (preset !== undefined) onChoose({ type: 'new', definition: preset });
      return;
    }
    const trimmed = name.trim();
    if (!namePattern.test(trimmed) || trimmed.length > PotentialLimits.nameMaxLength) {
      setError(t('potentials.invalidName'));
      return;
    }
    const same = existing.find((p) => p.name === trimmed);
    onChoose(
      same === undefined
        ? { type: 'new', definition: blankDefinition(trimmed, type) }
        : { type: 'existing', potentialId: same.id },
    );
  };

  return (
    <Modal
      title={t('potentials.chooseTitle')}
      testId="potential-choice-dialog"
      onClose={onCancel}
      onSubmit={submit}
      error={error}
    >
      <Field label={t('potentials.potential')}>
        <select
          autoFocus
          data-testid="potential-choice"
          value={choice}
          onChange={(e) => {
            setChoice(e.target.value);
            setError(null);
          }}
        >
          {existing.length === 0 ? null : (
            <optgroup label={t('potentials.existing')}>
              {existing.map((p) => (
                <option key={p.id} value={`existing:${p.id}`}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          )}
          {presets.length === 0 ? null : (
            <optgroup label={t('potentials.presets')}>
              {presets.map((p) => (
                <option key={p.name} value={`preset:${p.name}`}>
                  {`${p.name} (${t(`potentials.type.${p.type}`)})`}
                </option>
              ))}
            </optgroup>
          )}
          <option value="custom">{t('potentials.custom')}</option>
        </select>
      </Field>
      {choice === 'custom' ? (
        <div className="grid2">
          <Field label={t('potentials.name')}>
            <input
              data-testid="potential-custom-name"
              value={name}
              maxLength={PotentialLimits.nameMaxLength}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          </Field>
          <Field label={t('potentials.typeLabel')}>
            <select
              data-testid="potential-custom-type"
              value={type}
              onChange={(e) => {
                setType(e.target.value as PotentialType);
              }}
            >
              {PotentialTypes.map((v) => (
                <option key={v} value={v}>
                  {t(`potentials.type.${v}`)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      ) : null}
      <p className="hint">{t('potentials.rotateHint')}</p>
    </Modal>
  );
}

export interface ContinuationDialogProps {
  readonly initial: string;
  readonly onCancel: () => void;
  readonly onSubmit: (name: string) => void;
}

/** Bezeichnung der Unterbrechungsstelle (Vorschlag: letzte Eingabe). */
export function ContinuationDialog({ initial, onCancel, onSubmit }: ContinuationDialogProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      title={t('continuation.title')}
      testId="continuation-dialog"
      onClose={onCancel}
      error={error}
      onSubmit={() => {
        const trimmed = name.trim();
        if (!continuationPattern.test(trimmed) || trimmed.length > ConnectorLimits.nameMaxLength) {
          setError(t('continuation.invalidName'));
          return;
        }
        onSubmit(trimmed);
      }}
    >
      <Field label={t('continuation.name')}>
        <input
          autoFocus
          data-testid="continuation-name"
          value={name}
          maxLength={ConnectorLimits.nameMaxLength}
          placeholder="X1"
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </Field>
      <p className="hint">{t('potentials.rotateHint')}</p>
    </Modal>
  );
}

export interface PotentialManagerDialogProps {
  readonly state: DocumentState;
  readonly language: string;
  /** Führt einen Befehl aus (ein Undo-Schritt); Fehler werden im Dialog angezeigt. */
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
}

interface RowProps {
  readonly potential: PotentialDefinition;
  readonly usage: number;
  readonly language: string;
  readonly onPatch: (patch: Partial<Omit<PotentialDefinition, 'id'>>) => void;
  readonly onDelete: () => void;
}

function PotentialRow({ potential, usage, language, onPatch, onDelete }: RowProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(potential.name);
  const [lastName, setLastName] = useState(potential.name);
  const [voltage, setVoltage] = useState(potential.voltage);
  const [lastVoltage, setLastVoltage] = useState(potential.voltage);
  if (potential.name !== lastName) {
    setLastName(potential.name);
    setName(potential.name);
  }
  if (potential.voltage !== lastVoltage) {
    setLastVoltage(potential.voltage);
    setVoltage(potential.voltage);
  }
  const testId = `potential-row-${potential.name}`;
  return (
    <tr data-testid={testId}>
      <td>
        <input
          data-testid="potential-name"
          aria-label={t('potentials.name')}
          value={name}
          maxLength={PotentialLimits.nameMaxLength}
          onChange={(e) => {
            setName(e.target.value);
          }}
          onBlur={() => {
            if (name.trim() !== potential.name) onPatch({ name: name.trim() });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (name.trim() !== potential.name) onPatch({ name: name.trim() });
            }
          }}
        />
      </td>
      <td>
        <select
          data-testid="potential-type"
          aria-label={t('potentials.typeLabel')}
          value={potential.type}
          onChange={(e) => {
            onPatch({ type: e.target.value as PotentialType });
          }}
        >
          {PotentialTypes.map((v) => (
            <option key={v} value={v}>
              {t(`potentials.type.${v}`)}
            </option>
          ))}
        </select>
      </td>
      <td>
        <input
          data-testid="potential-voltage"
          aria-label={t('potentials.voltage')}
          value={voltage}
          maxLength={PotentialLimits.voltageMaxLength}
          onChange={(e) => {
            setVoltage(e.target.value);
          }}
          onBlur={() => {
            if (voltage !== potential.voltage) onPatch({ voltage });
          }}
        />
      </td>
      <td>
        <select
          data-testid="potential-color"
          aria-label={t('potentials.defaultColor')}
          value={potential.defaultColor ?? ''}
          onChange={(e) => {
            onPatch({ defaultColor: e.target.value === '' ? null : e.target.value });
          }}
        >
          <option value="">{t('inspector.option.notSet')}</option>
          {WireColorChoices.map((c) => (
            <option key={c} value={c}>
              {t(`inspector.option.wireColor.${c}`)}
            </option>
          ))}
        </select>
      </td>
      <td>
        <select
          data-testid="potential-cross-section"
          aria-label={t('potentials.defaultCrossSection')}
          value={
            potential.defaultCrossSection === null ? '' : String(potential.defaultCrossSection)
          }
          onChange={(e) => {
            onPatch({
              defaultCrossSection: e.target.value === '' ? null : Number(e.target.value),
            });
          }}
        >
          <option value="">{t('inspector.option.notSet')}</option>
          {crossSectionChoices(potential.defaultCrossSection).map((v) => (
            <option key={v} value={String(v)}>
              {formatCrossSection(v, language)}
            </option>
          ))}
        </select>
      </td>
      <td data-testid="potential-usage">{usage}</td>
      <td>
        <button type="button" data-testid="potential-delete" onClick={onDelete}>
          {t('potentials.delete')}
        </button>
      </td>
    </tr>
  );
}

/** Potenziale verwalten: Liste, Neu (Vorlage/eigen), Umbenennen, Löschen, Vorgaben Farbe/Querschnitt. */
export function PotentialManagerDialog(props: PotentialManagerDialogProps) {
  const { state, execute, describe, onClose, language } = props;
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const [newChoice, setNewChoice] = useState('');
  const potentials = useMemo(() => sortedPotentials(state), [state]);
  const presets = PotentialPresets.filter((p) => !potentials.some((e) => e.name === p.name));
  const usage = (id: EntityId): number => state.getPotentialConnectorIds(id).length;
  const run = (command: Command): void => {
    const failure = execute(command);
    setError(failure === null ? null : describe(failure));
  };
  const add = (): void => {
    if (newChoice.startsWith('preset:')) {
      const preset = PotentialPresets.find((p) => p.name === newChoice.slice('preset:'.length));
      if (preset !== undefined) run(createPotential(preset));
      setNewChoice('');
      return;
    }
    const trimmed = newChoice.trim();
    if (!namePattern.test(trimmed)) {
      setError(t('potentials.invalidName'));
      return;
    }
    run(createPotential(blankDefinition(trimmed, 'other')));
    setNewChoice('');
  };
  return (
    <Modal
      title={t('potentials.manageTitle')}
      testId="potential-manager"
      onClose={onClose}
      error={error}
      wide
    >
      {potentials.length === 0 ? (
        <p className="hint" data-testid="potentials-empty">
          {t('potentials.empty')}
        </p>
      ) : (
        <table className="potential-table">
          <thead>
            <tr>
              <th>{t('potentials.name')}</th>
              <th>{t('potentials.typeLabel')}</th>
              <th>{t('potentials.voltage')}</th>
              <th>{t('potentials.defaultColor')}</th>
              <th>{t('potentials.defaultCrossSection')}</th>
              <th>{t('potentials.usage')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {potentials.map((p) => (
              <PotentialRow
                key={p.id}
                potential={p}
                usage={usage(p.id)}
                language={language}
                onPatch={(patch) => {
                  run(updatePotential(p.id, patch));
                }}
                onDelete={() => {
                  run(deletePotentials([p.id]));
                }}
              />
            ))}
          </tbody>
        </table>
      )}
      <div className="row">
        <input
          data-testid="potential-new-name"
          aria-label={t('potentials.newName')}
          placeholder={t('potentials.newName')}
          list="potential-presets"
          value={newChoice.startsWith('preset:') ? '' : newChoice}
          onChange={(e) => {
            const value = e.target.value;
            const preset = presets.find((p) => p.name === value);
            setNewChoice(preset === undefined ? value : `preset:${preset.name}`);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <datalist id="potential-presets">
          {presets.map((p) => (
            <option key={p.name} value={p.name} />
          ))}
        </datalist>
        <button type="button" data-testid="potential-add" onClick={add}>
          {t('potentials.add')}
        </button>
      </div>
    </Modal>
  );
}
