import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { orderedCabinetIds } from '@ecad/core';
import { CabinetScalePresets, type DocumentState, type EntityId } from '@ecad/core/contracts';
import type { DocumentAdapter } from '../document/DocumentAdapter';
import type { EditorController } from '../editor/EditorController';
import './cabinetViewControl.css';

export interface CabinetViewControlProps {
  readonly adapter: DocumentAdapter;
  readonly controller: EditorController;
}

const DefaultScale = 5;

/** Flächen aller Schränke in Navigator-Reihenfolge, beschriftet `Schrank: Fläche`. */
export function cabinetSurfaceOptions(state: DocumentState): { id: EntityId; label: string }[] {
  return orderedCabinetIds(state).flatMap((cabinetId) => {
    const cabinet = state.cabinets.get(cabinetId);
    return state.getCabinetSurfaceIds(cabinetId).flatMap((id) => {
      const surface = state.cabinetSurfaces.get(id);
      return surface === undefined
        ? []
        : [{ id, label: `${cabinet?.name ?? ''}: ${surface.name}` }];
    });
  });
}

/**
 * M8 T9: „Schrankansicht einfügen“ auf Seiten der Art `cabinetLayout`. Fläche und Maßstab wählen, dann
 * mit einem Klick auf dem Blatt absetzen (Esc bricht ab).
 */
export function CabinetViewControl({ adapter, controller }: CabinetViewControlProps) {
  const { t } = useTranslation();
  const state = useSyncExternalStore(adapter.subscribe, () => adapter.state);
  const pageId = useSyncExternalStore(
    controller.subscribeStatus,
    () => controller.getStatus().pageId,
  );
  const placing = useSyncExternalStore(
    controller.subscribeStatus,
    () => controller.getStatus().placingCabinetView,
  );
  const [chosen, setChosen] = useState<EntityId>('');
  const [scale, setScale] = useState<number>(DefaultScale);
  const page = pageId === null ? undefined : state?.pages.get(pageId);
  if (state === null || page?.kind !== 'cabinetLayout') return null;
  const surfaces = cabinetSurfaceOptions(state);
  const surfaceId = surfaces.some((s) => s.id === chosen) ? chosen : (surfaces[0]?.id ?? '');
  return (
    <div className="cabinet-view-control" data-testid="cabinet-view-control">
      {surfaces.length === 0 ? (
        <span>{t('cabinet.editor.noSurface')}</span>
      ) : (
        <>
          <label>
            {t('cabinet.editor.surface')}
            <select
              data-testid="cabinet-view-surface"
              value={surfaceId}
              onChange={(event) => {
                setChosen(event.target.value);
              }}
            >
              {surfaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('cabinet.editor.scale')}
            <select
              data-testid="cabinet-view-scale"
              value={scale}
              onChange={(event) => {
                setScale(Number(event.target.value));
              }}
            >
              {CabinetScalePresets.map((n) => (
                <option key={n} value={n}>{`1:${String(n)}`}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            data-testid="cabinet-view-insert"
            aria-pressed={placing}
            title={t('cabinet.editor.insertHint')}
            onClick={(event) => {
              // Tastatur (Esc) gehört danach wieder der Zeichenfläche.
              event.currentTarget.blur();
              controller.startCabinetView(surfaceId, scale);
            }}
          >
            {t('cabinet.editor.insert')}
          </button>
        </>
      )}
    </div>
  );
}
