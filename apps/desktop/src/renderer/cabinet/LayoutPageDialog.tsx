import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CabinetScalePresets,
  type Command,
  type DocumentState,
  type EntityId,
} from '@ecad/core/contracts';
import { createLayoutPage } from '@ecad/core';
import { Field, Modal } from '../ui/Modal';

export interface LayoutPageDialogProps {
  readonly state: DocumentState;
  readonly onCreate: (command: Command) => string | null;
  readonly onClose: () => void;
}

/** Aufbauplan-Seite anlegen: Flächen, Anlage (=), Maßstab; Blattformat aus den Projekteinstellungen. */
export function LayoutPageDialog({ state, onCreate, onClose }: LayoutPageDialogProps) {
  const { t } = useTranslation();
  const surfaces = [...state.cabinets.values()]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .flatMap((cabinet) =>
      state.getCabinetSurfaceIds(cabinet.id).flatMap((id) => {
        const surface = state.cabinetSurfaces.get(id);
        return surface === undefined
          ? []
          : [{ id, cabinetId: cabinet.id, label: `${cabinet.name}, ${surface.name}` }];
      }),
    );
  const functions = [...state.structureNodes.values()].filter((n) => n.aspect === 'function');
  const [chosen, setChosen] = useState<ReadonlySet<EntityId>>(
    // Nur ein Schrank vorgewählt: mehrere Schränke auf einem Blatt werden schnell zu klein.
    () => new Set(surfaces.filter((s) => s.cabinetId === surfaces[0]?.cabinetId).map((s) => s.id)),
  );
  const [functionId, setFunctionId] = useState('');
  const [title, setTitle] = useState(t('cabinet.layoutDialog.defaultTitle'));
  const [scale, setScale] = useState('auto');
  const [error, setError] = useState<string | null>(null);

  return (
    <Modal
      title={t('cabinet.layoutDialog.title')}
      testId="cabinet-layout-dialog"
      onClose={onClose}
      error={error}
      submitDisabled={chosen.size === 0}
      onSubmit={() => {
        const failure = onCreate(
          createLayoutPage({
            surfaceIds: surfaces.filter((s) => chosen.has(s.id)).map((s) => s.id),
            functionNodeId: functionId === '' ? null : functionId,
            title,
            format: state.settings.defaultPageFormat,
            orientation: state.settings.defaultPageOrientation,
            scale: scale === 'auto' ? 'auto' : Number(scale),
          }),
        );
        if (failure === null) onClose();
        else setError(failure);
      }}
    >
      {surfaces.length === 0 ? <p className="hint">{t('cabinet.empty')}</p> : null}
      {surfaces.map((s) => (
        <label key={s.id} className="radio-row">
          <input
            type="checkbox"
            data-testid="cabinet-layout-surface"
            checked={chosen.has(s.id)}
            onChange={(e) => {
              const next = new Set(chosen);
              if (e.target.checked) next.add(s.id);
              else next.delete(s.id);
              setChosen(next);
            }}
          />
          {s.label}
        </label>
      ))}
      <Field label={t('cabinet.layoutDialog.function')}>
        <select
          value={functionId}
          onChange={(e) => {
            setFunctionId(e.target.value);
          }}
        >
          <option value="">{t('cabinet.layoutDialog.noFunction')}</option>
          {functions.map((n) => (
            <option key={n.id} value={n.id}>
              ={n.code}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('cabinet.layoutDialog.pageTitle')}>
        <input
          data-testid="cabinet-layout-title"
          value={title}
          maxLength={200}
          onChange={(e) => {
            setTitle(e.target.value);
          }}
        />
      </Field>
      <Field label={t('cabinet.layoutDialog.scale')}>
        <select
          data-testid="cabinet-layout-scale"
          value={scale}
          onChange={(e) => {
            setScale(e.target.value);
          }}
        >
          <option value="auto">{t('cabinet.layoutDialog.auto')}</option>
          {CabinetScalePresets.map((s) => (
            <option key={s} value={String(s)}>
              1:{s}
            </option>
          ))}
        </select>
      </Field>
    </Modal>
  );
}
