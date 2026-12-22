import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  Cabinet,
  DocumentState,
  EntityId,
  NewCabinetSurfaceInput,
} from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';
import { parseMm } from './cabinetLogic';

export interface NewCabinetDialogProps {
  readonly state: DocumentState;
  /** Legt an und liefert die Fehlermeldung, sonst `null`. */
  readonly onCreate: (input: {
    cabinet: Omit<Cabinet, 'id'>;
    surfaces: NewCabinetSurfaceInput[];
  }) => string | null;
  readonly onClose: () => void;
}

/** Ortsknoten mit vollem Kennzeichen (`+S1`), ohne die schon vergebenen. */
export function freeLocations(state: DocumentState): { id: EntityId; label: string }[] {
  const label = (id: EntityId): string => {
    const node = state.structureNodes.get(id);
    if (node === undefined) return '';
    return node.parentId === null ? `+${node.code}` : `${label(node.parentId)}.${node.code}`;
  };
  return [...state.structureNodes.values()]
    .filter((n) => n.aspect === 'location' && state.getCabinetByLocation(n.id) === undefined)
    .map((n) => ({ id: n.id, label: label(n.id) }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}

interface SurfaceDraft {
  readonly enabled: boolean;
  readonly name: string;
  readonly width: string;
  readonly height: string;
  readonly depth: string;
}

/** Assistent „Neuer Schrank“: Ort, Außenmaße, Montageplatte und Tür in einem Schritt. */
export function NewCabinetDialog({ state, onCreate, onClose }: NewCabinetDialogProps) {
  const { t } = useTranslation();
  const [locations] = useState(() => freeLocations(state));
  const [location, setLocation] = useState<string>(locations[0]?.id ?? '');
  const suggestedName = (id: string): string => {
    const node = state.structureNodes.get(id);
    return t('cabinet.defaultName', { code: node?.code ?? String(state.cabinets.size + 1) });
  };
  const [name, setName] = useState<string | null>(null);
  const [outer, setOuter] = useState({ width: '600', height: '800', depth: '250' });
  const [plate, setPlate] = useState<SurfaceDraft>({
    enabled: true,
    name: t('cabinet.surfaceKind.mountingPlate'),
    width: '500',
    height: '700',
    depth: '200',
  });
  const [door, setDoor] = useState<SurfaceDraft>({
    enabled: true,
    name: t('cabinet.surfaceKind.door'),
    width: '560',
    height: '760',
    depth: '60',
  });
  const [error, setError] = useState<string | null>(null);

  const optional = (text: string): number | null | undefined =>
    text.trim() === '' ? null : (parseMm(text) ?? undefined);

  const submit = (): void => {
    const sizes = [optional(outer.width), optional(outer.height), optional(outer.depth)];
    const surfaces: NewCabinetSurfaceInput[] = [];
    for (const [kind, draft] of [
      ['mountingPlate', plate],
      ['door', door],
    ] as const) {
      if (!draft.enabled) continue;
      const width = parseMm(draft.width);
      const height = parseMm(draft.height);
      const depth = optional(draft.depth);
      if (width === null || height === null || depth === undefined) {
        setError(t('cabinet.invalidNumber'));
        return;
      }
      surfaces.push({ kind, name: draft.name, width, height, availableDepth: depth });
    }
    const [outerWidth, outerHeight, outerDepth] = sizes;
    if (outerWidth === undefined || outerHeight === undefined || outerDepth === undefined) {
      setError(t('cabinet.invalidNumber'));
      return;
    }
    const failure = onCreate({
      cabinet: {
        name: name ?? suggestedName(location),
        description: '',
        locationNodeId: location === '' ? null : location,
        outerWidth,
        outerHeight,
        outerDepth,
      },
      surfaces,
    });
    if (failure !== null) setError(failure);
  };

  const surfaceFields = (
    id: 'plate' | 'door',
    draft: SurfaceDraft,
    set: (next: SurfaceDraft) => void,
  ) => (
    <fieldset>
      <legend>
        <label className="radio-row">
          <input
            type="checkbox"
            data-testid={`cabinet-new-${id}`}
            checked={draft.enabled}
            onChange={(e) => {
              set({ ...draft, enabled: e.target.checked });
            }}
          />
          {draft.name}
        </label>
      </legend>
      <div className="cabinet-grid3">
        {(['width', 'height', 'depth'] as const).map((key) => (
          <Field key={key} label={t(`cabinet.field.${key === 'depth' ? 'availableDepth' : key}`)}>
            <input
              data-testid={`cabinet-new-${id}-${key}`}
              inputMode="decimal"
              disabled={!draft.enabled}
              value={draft[key]}
              onChange={(e) => {
                set({ ...draft, [key]: e.target.value });
              }}
            />
          </Field>
        ))}
      </div>
    </fieldset>
  );

  return (
    <Modal
      title={t('cabinet.newDialog.title')}
      testId="cabinet-new-dialog"
      onClose={onClose}
      onSubmit={submit}
      submitLabel={t('cabinet.newDialog.create')}
      error={error}
      wide
    >
      <Field label={t('cabinet.field.location')}>
        <select
          data-testid="cabinet-new-location"
          value={location}
          onChange={(e) => {
            setLocation(e.target.value);
          }}
        >
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
          {state.getCabinetByLocation(null) === undefined ? (
            <option value="">{t('cabinet.noLocation')}</option>
          ) : null}
        </select>
      </Field>
      <p className="hint">{t('cabinet.newDialog.locationHint')}</p>
      <Field label={t('cabinet.field.name')}>
        <input
          data-testid="cabinet-new-name"
          value={name ?? suggestedName(location)}
          maxLength={64}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </Field>
      <div className="cabinet-grid3">
        {(['width', 'height', 'depth'] as const).map((key) => (
          <Field key={key} label={t(`cabinet.field.outer_${key}`)}>
            <input
              data-testid={`cabinet-new-outer-${key}`}
              inputMode="decimal"
              value={outer[key]}
              onChange={(e) => {
                setOuter({ ...outer, [key]: e.target.value });
              }}
            />
          </Field>
        ))}
      </div>
      {surfaceFields('plate', plate, setPlate)}
      {surfaceFields('door', door, setDoor)}
    </Modal>
  );
}
