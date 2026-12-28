import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocumentState, EntityId, Layer } from '@ecad/core/contracts';

export interface LayerPanelProps {
  readonly state: DocumentState | null;
  readonly onUpdate: (id: EntityId, patch: Partial<Layer>) => void;
  readonly onCreate: () => void;
  readonly onDelete: (id: EntityId) => void;
}

/** Stabiler Schlüssel für Testkennungen: mitgelieferter Schlüssel oder ID. */
export const layerKey = (layer: Layer): string => layer.builtinKey ?? layer.id;

export const LayerPanel = memo(function LayerPanel({
  state,
  onUpdate,
  onCreate,
  onDelete,
}: LayerPanelProps) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<EntityId | null>(null);
  const layers = useMemo(
    () =>
      state === null ? [] : [...state.layers.values()].sort((a, b) => b.sortOrder - a.sortOrder),
    [state],
  );
  const current = layers.find((l) => l.id === selected) ?? null;
  return (
    <aside
      className="layers"
      data-area="layers"
      tabIndex={-1}
      data-testid="layer-panel"
      aria-label={t('layerPanel.title')}
    >
      <header>
        <h2>{t('layerPanel.title')}</h2>
      </header>
      <ul>
        {layers.map((layer) => {
          const key = layerKey(layer);
          const label =
            layer.builtinKey === null ? layer.name : t(`layers.builtin.${layer.builtinKey}`);
          return (
            <li
              key={layer.id}
              className={layer.id === selected ? 'layer-row selected' : 'layer-row'}
              data-testid={`layer-row-${key}`}
              onClick={() => {
                setSelected(layer.id);
              }}
            >
              <input
                type="checkbox"
                title={t('layerPanel.visible')}
                aria-label={`${label}: ${t('layerPanel.visible')}`}
                data-testid={`layer-visible-${key}`}
                checked={layer.visible}
                onChange={(e) => {
                  onUpdate(layer.id, { visible: e.target.checked });
                }}
              />
              <input
                type="checkbox"
                title={t('layerPanel.locked')}
                aria-label={`${label}: ${t('layerPanel.locked')}`}
                data-testid={`layer-locked-${key}`}
                checked={layer.locked}
                onChange={(e) => {
                  onUpdate(layer.id, { locked: e.target.checked });
                }}
              />
              <input
                type="color"
                title={t('layerPanel.color')}
                aria-label={`${label}: ${t('layerPanel.color')}`}
                data-testid={`layer-color-${key}`}
                defaultValue={layer.color}
                key={`${layer.id}-${layer.color}`}
                onBlur={(e) => {
                  if (e.target.value !== layer.color) onUpdate(layer.id, { color: e.target.value });
                }}
              />
              {layer.builtinKey === null ? (
                <input
                  className="layer-name"
                  aria-label={t('layerPanel.name')}
                  data-testid={`layer-name-${key}`}
                  defaultValue={layer.name}
                  key={`${layer.id}-${layer.name}`}
                  maxLength={100}
                  onBlur={(e) => {
                    const value = e.target.value.trim();
                    if (value !== '' && value !== layer.name) onUpdate(layer.id, { name: value });
                  }}
                />
              ) : (
                <span className="layer-name">{label}</span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="nav-buttons">
        <button type="button" data-testid="layer-new" disabled={state === null} onClick={onCreate}>
          {t('layerPanel.new')}
        </button>
        <button
          type="button"
          data-testid="layer-delete"
          disabled={current?.builtinKey !== null}
          onClick={() => {
            if (current !== null) onDelete(current.id);
          }}
        >
          {t('layerPanel.delete')}
        </button>
      </div>
    </aside>
  );
});
