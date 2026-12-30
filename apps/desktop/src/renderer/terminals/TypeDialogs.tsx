import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CableTypePresets,
  TerminalTypePresets,
  createCableType,
  createTerminalType,
  deleteCableType,
  deleteTerminalType,
  formatCableCoreSummary,
  naturalCompareDesignation,
  updateCableType,
  updateTerminalType,
} from '@ecad/core';
import {
  CableLimits,
  TerminalFunctionKinds,
  TerminalLimits,
  type Command,
  type DocumentState,
  type EcadError,
  type TerminalFunctionKind,
  type TerminalType,
} from '@ecad/core/contracts';
import { OwnerArticles } from '../articles/OwnerArticles';
import { Modal } from '../ui/Modal';
import { formatCrossSection, isWireColor, parseCrossSection } from '../panels/wireValues';
import { CommitInput } from './CommitInput';

export interface TypeDialogProps {
  readonly state: DocumentState;
  readonly language: 'de' | 'en';
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
}

/** Vorlagen, die im Projekt noch nicht als Typ gleichen Namens vorhanden sind. */
export function missingPresets<T extends { readonly name: string }>(
  presets: readonly T[],
  existing: Iterable<{ readonly name: string }>,
): T[] {
  const names = new Set([...existing].map((e) => e.name));
  return presets.filter((p) => !names.has(p.name));
}

const PerLevel = 'perLevel';
type TypePatch = Parameters<typeof updateTerminalType>[1];

/** Auswahl in „Funktion“: eine Funktion für die ganze Klemme oder je Ebene eine eigene. */
export function functionPatch(type: TerminalType, choice: string): TypePatch {
  if (choice !== PerLevel) {
    return { functionKind: choice as TerminalFunctionKind, levelFunctions: undefined };
  }
  if (type.levelFunctions !== undefined) return {};
  return {
    levelFunctions: Array.from({ length: type.levelCount }, () => type.functionKind),
  };
}

/** Neue Ebenenzahl. Bleibt eine Ebene übrig, wird ihre Funktion die des Typs. */
export function levelCountPatch(type: TerminalType, levelCount: number): TypePatch {
  const first = type.levelFunctions?.[0];
  return levelCount === 1 && first !== undefined
    ? { levelCount, functionKind: first, levelFunctions: undefined }
    : { levelCount };
}

/** Funktion des Klemmentyps, bei Mehrstockklemmen auf Wunsch je Ebene (ADR 0090). */
function FunctionCell(props: {
  readonly type: TerminalType;
  readonly onPatch: (patch: TypePatch) => void;
}) {
  const { type, onPatch } = props;
  const { t } = useTranslation();
  const levels = type.levelFunctions;
  const kinds = TerminalFunctionKinds.map((k) => (
    <option key={k} value={k}>
      {t(`terminalTypes.functionKind.${k}`)}
    </option>
  ));
  return (
    <>
      <select
        data-testid="terminal-type-function"
        aria-label={t('terminalTypes.function')}
        value={levels === undefined ? type.functionKind : PerLevel}
        onChange={(e) => {
          onPatch(functionPatch(type, e.target.value));
        }}
      >
        {kinds}
        {type.levelCount > 1 || levels !== undefined ? (
          <option value={PerLevel}>{t('terminalTypes.perLevel')}</option>
        ) : null}
      </select>
      {levels?.map((kind, i) => (
        <label key={i} className="terminal-level">
          <span>{t('terminalTypes.level', { level: i + 1 })}</span>
          <select
            data-testid="terminal-type-level-function"
            aria-label={t('terminalTypes.levelFunction', { level: i + 1 })}
            value={kind}
            onChange={(e) => {
              const next = e.target.value as TerminalFunctionKind;
              onPatch({ levelFunctions: levels.map((k, j) => (j === i ? next : k)) });
            }}
          >
            {kinds}
          </select>
        </label>
      ))}
    </>
  );
}

/** Fenster „Klemmentypen“: Typen des Projekts bearbeiten, aus Vorlagen anlegen, unbenutzte löschen. */
export function TerminalTypesDialog(props: TypeDialogProps) {
  const { state, describe, language } = props;
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const types = useMemo(
    () =>
      [...state.terminalTypes.values()].sort((a, b) => naturalCompareDesignation(a.name, b.name)),
    [state],
  );
  const presets = missingPresets(TerminalTypePresets, types);
  const [preset, setPreset] = useState('');
  const run = (command: Command): void => {
    const failure = props.execute(command);
    setError(failure === null ? null : describe(failure));
  };
  const chosen = presets.find((p) => p.name === preset) ?? presets[0];

  return (
    <Modal
      title={t('terminalTypes.title')}
      testId="terminal-types-dialog"
      onClose={props.onClose}
      error={error}
      wide
    >
      <table className="strip-table">
        <thead>
          <tr>
            <th>{t('terminalTypes.name')}</th>
            <th>{t('terminalTypes.description')}</th>
            <th>{t('terminalTypes.function')}</th>
            <th>{t('terminalTypes.levels')}</th>
            <th>{t('terminalTypes.crossSection')}</th>
            <th>{t('terminalTypes.color')}</th>
            <th>{t('terminalTypes.endPlate')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {types.map((type) => (
            <tr key={type.id} data-testid="terminal-type-row" data-name={type.name}>
              <td>
                <CommitInput
                  testId="terminal-type-name"
                  label={t('terminalTypes.name')}
                  value={type.name}
                  maxLength={TerminalLimits.typeNameMaxLength}
                  onCommit={(name) => {
                    run(updateTerminalType(type.id, { name: name.trim() }));
                  }}
                />
              </td>
              <td>
                <CommitInput
                  testId="terminal-type-description"
                  label={t('terminalTypes.description')}
                  value={type.description}
                  maxLength={TerminalLimits.descriptionMaxLength}
                  onCommit={(description) => {
                    run(updateTerminalType(type.id, { description }));
                  }}
                />
              </td>
              <td>
                <FunctionCell
                  type={type}
                  onPatch={(patch) => {
                    run(updateTerminalType(type.id, patch));
                  }}
                />
              </td>
              <td>
                <select
                  data-testid="terminal-type-levels"
                  aria-label={t('terminalTypes.levels')}
                  value={String(type.levelCount)}
                  onChange={(e) => {
                    run(updateTerminalType(type.id, levelCountPatch(type, Number(e.target.value))));
                  }}
                >
                  {Array.from({ length: TerminalLimits.maxLevels }, (_, i) => (
                    <option key={i} value={String(i + 1)}>
                      {i + 1}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <CommitInput
                  testId="terminal-type-cross-section"
                  label={t('terminalTypes.crossSection')}
                  value={
                    type.ratedCrossSection === null
                      ? ''
                      : formatCrossSection(type.ratedCrossSection, language)
                  }
                  onCommit={(text) => {
                    const value = parseCrossSection(text);
                    if (value === undefined) setError(t('cables.invalidCrossSection'));
                    else run(updateTerminalType(type.id, { ratedCrossSection: value }));
                  }}
                />
              </td>
              <td>
                <CommitInput
                  testId="terminal-type-color"
                  label={t('terminalTypes.color')}
                  value={type.color ?? ''}
                  onCommit={(text) => {
                    const color = text.trim().toUpperCase();
                    if (color !== '' && !isWireColor(color)) setError(t('cables.invalidColor'));
                    else run(updateTerminalType(type.id, { color: color === '' ? null : color }));
                  }}
                />
              </td>
              <td>
                <input
                  type="checkbox"
                  aria-label={t('terminalTypes.endPlate')}
                  checked={type.requiresEndPlate}
                  onChange={(e) => {
                    run(updateTerminalType(type.id, { requiresEndPlate: e.target.checked }));
                  }}
                />
              </td>
              <td>
                <button
                  type="button"
                  data-testid="terminal-type-delete"
                  onClick={() => {
                    run(deleteTerminalType(type.id));
                  }}
                >
                  {t('navigator.delete')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {types.length === 0 ? <p className="hint">{t('terminalTypes.empty')}</p> : null}
      {types.map((type) => (
        <OwnerArticles
          key={type.id}
          state={state}
          owner={{ kind: 'terminalType', id: type.id }}
          label={t('articles.assign.ofType', { name: type.name })}
          execute={run}
          onInvalid={setError}
        />
      ))}
      <div className="row wrap">
        <select
          data-testid="terminal-type-preset"
          aria-label={t('terminalTypes.preset')}
          value={chosen?.name ?? ''}
          disabled={presets.length === 0}
          onChange={(e) => {
            setPreset(e.target.value);
          }}
        >
          {presets.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          data-testid="terminal-type-add-preset"
          disabled={chosen === undefined}
          onClick={() => {
            if (chosen !== undefined) run(createTerminalType(chosen));
          }}
        >
          {t('terminalTypes.addPreset')}
        </button>
      </div>
    </Modal>
  );
}

/** Fenster „Kabeltypen“: Name, Beschreibung, Nennspannung bearbeiten, aus Vorlagen anlegen, löschen. */
export function CableTypesDialog(props: TypeDialogProps) {
  const { state, describe, language } = props;
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const types = useMemo(
    () => [...state.cableTypes.values()].sort((a, b) => naturalCompareDesignation(a.name, b.name)),
    [state],
  );
  const presets = missingPresets(CableTypePresets, types);
  const [preset, setPreset] = useState('');
  const chosen = presets.find((p) => p.name === preset) ?? presets[0];
  const run = (command: Command): void => {
    const failure = props.execute(command);
    setError(failure === null ? null : describe(failure));
  };
  const separator = language === 'de' ? ',' : '.';

  return (
    <Modal
      title={t('cableTypes.title')}
      testId="cable-types-dialog"
      onClose={props.onClose}
      error={error}
      wide
    >
      <table className="strip-table">
        <thead>
          <tr>
            <th>{t('cableTypes.name')}</th>
            <th>{t('cableTypes.description')}</th>
            <th>{t('cableTypes.voltage')}</th>
            <th>{t('cableTypes.cores')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {types.map((type) => (
            <tr key={type.id} data-testid="cable-type-row" data-name={type.name}>
              <td>
                <CommitInput
                  testId="cable-type-name"
                  label={t('cableTypes.name')}
                  value={type.name}
                  maxLength={CableLimits.typeNameMaxLength}
                  onCommit={(name) => {
                    run(updateCableType(type.id, { name: name.trim() }));
                  }}
                />
              </td>
              <td>
                <CommitInput
                  testId="cable-type-description"
                  label={t('cableTypes.description')}
                  value={type.description}
                  maxLength={CableLimits.descriptionMaxLength}
                  onCommit={(description) => {
                    run(updateCableType(type.id, { description }));
                  }}
                />
              </td>
              <td>
                <CommitInput
                  testId="cable-type-voltage"
                  label={t('cableTypes.voltage')}
                  value={type.voltageRating}
                  maxLength={CableLimits.voltageRatingMaxLength}
                  onCommit={(voltageRating) => {
                    run(updateCableType(type.id, { voltageRating }));
                  }}
                />
              </td>
              <td title={type.cores.map((c) => c.designation).join(', ')}>
                {formatCableCoreSummary(type.cores, separator)}
              </td>
              <td>
                <button
                  type="button"
                  data-testid="cable-type-delete"
                  onClick={() => {
                    run(deleteCableType(type.id));
                  }}
                >
                  {t('navigator.delete')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {types.length === 0 ? <p className="hint">{t('cableTypes.empty')}</p> : null}
      {types.map((type) => (
        <OwnerArticles
          key={type.id}
          state={state}
          owner={{ kind: 'cableType', id: type.id }}
          label={t('articles.assign.ofType', { name: type.name })}
          execute={run}
          onInvalid={setError}
        />
      ))}
      <div className="row wrap">
        <select
          data-testid="cable-type-preset"
          aria-label={t('cableTypes.preset')}
          value={chosen?.name ?? ''}
          disabled={presets.length === 0}
          onChange={(e) => {
            setPreset(e.target.value);
          }}
        >
          {presets.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          data-testid="cable-type-add-preset"
          disabled={chosen === undefined}
          onClick={() => {
            if (chosen !== undefined) run(createCableType(chosen));
          }}
        >
          {t('cableTypes.addPreset')}
        </button>
      </div>
    </Modal>
  );
}
