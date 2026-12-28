import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { buildPlcTree } from '@ecad/core';
import type { DocumentState, EntityId } from '@ecad/core/contracts';
import { useToggleSet } from '../ui/useToggleSet';
import { VirtualTree, type TreeRow } from '../ui/VirtualTree';
import type { PlcWindowFocus } from './PlcWindow';

export interface PlcNavigatorProps {
  readonly state: DocumentState | null;
  /** Reiter sichtbar? Verdeckt wird der Baum nicht berechnet; Aufklappzustand bleibt erhalten. */
  readonly visible: boolean;
  readonly onReveal: (pageId: EntityId, objectId: EntityId) => void;
  /** Fenster „SPS und Bus“ öffnen (ohne Ziel: Übersicht). */
  readonly onOpen: (focus?: PlcWindowFocus) => void;
}

/**
 * Navigator „SPS“: Stationen, Baugruppen, Kanäle. Klick klappt auf, Doppelklick bzw. Eingabe öffnet das
 * Fenster bzw. springt zur Darstellung des Kanals.
 */
export const PlcNavigator = memo(function PlcNavigator(props: PlcNavigatorProps) {
  const { t } = useTranslation();
  const { state, visible } = props;
  const [closed, toggle] = useToggleSet();
  const tree = useMemo(
    () => (state === null || !visible ? null : buildPlcTree(state)),
    [state, visible],
  );
  if (state === null) return <p className="hint">{t('navigator.emptyProject')}</p>;
  if (tree === null) return null;
  const reveal = (objectId: EntityId): void => {
    const object = state.pageObjects.get(objectId);
    if (object !== undefined) props.onReveal(object.pageId, objectId);
  };

  const rows: TreeRow[] = [];
  for (const station of tree) {
    if (station.type !== 'station') continue;
    const stationKey = station.stationId ?? 'none';
    const stationText = station.stationId === null ? t('plc.noStation') : station.label;
    const stationOpen = !closed.has(stationKey);
    const openStation = (): void => {
      if (station.stationId !== null) props.onOpen({ type: 'station', id: station.stationId });
    };
    rows.push({
      id: stationKey,
      level: 1,
      text: stationText,
      expanded: stationOpen,
      onToggle: () => {
        toggle(stationKey);
      },
      onActivate: openStation,
      render: (item) => (
        <button
          {...item}
          type="button"
          className="tree-row group"
          data-testid="navigator-plc-station"
          onDoubleClick={openStation}
        >
          {stationText}
        </button>
      ),
    });
    if (!stationOpen) continue;
    for (const module of station.children) {
      if (module.type !== 'module') continue;
      const expanded = !closed.has(module.moduleId);
      const openModule = (): void => {
        if (!expanded) toggle(module.moduleId);
        props.onOpen({ type: 'module', id: module.moduleId });
      };
      rows.push({
        id: module.moduleId,
        level: 2,
        text: module.label,
        expanded,
        onToggle: () => {
          toggle(module.moduleId);
        },
        onActivate: openModule,
        render: (item) => (
          <button
            {...item}
            type="button"
            className="tree-row device"
            data-testid="navigator-plc-module"
            data-label={module.label}
            onClick={(e) => {
              if (e.detail <= 1) toggle(module.moduleId);
            }}
            onDoubleClick={openModule}
          >
            <span className="designation">{module.label}</span>
            <span className="page-title"> {state.plcModules.get(module.moduleId)?.typeLabel}</span>
          </button>
        ),
      });
      if (!expanded) continue;
      for (const channel of module.children) {
        if (channel.type !== 'channel') continue;
        const first = channel.objectIds[0];
        const show = (): void => {
          if (first !== undefined) reveal(first);
        };
        rows.push({
          id: channel.channelId,
          level: 3,
          text: channel.label,
          onActivate: show,
          render: (item) => (
            <button
              {...item}
              type="button"
              className={`tree-row representation plc-channel-node${first === undefined ? ' unplaced' : ''}`}
              data-testid="navigator-plc-channel"
              onDoubleClick={show}
            >
              {channel.label}
            </button>
          ),
        });
      }
    }
  }

  return (
    <div className="navigator" data-testid="plc-navigator">
      <button
        type="button"
        data-testid="plc-navigator-manage"
        onClick={() => {
          props.onOpen();
        }}
      >
        {t('plc.navigator.manage')}
      </button>
      {tree.length === 0 ? <p className="hint">{t('plc.navigator.empty')}</p> : null}
      <VirtualTree rows={rows} label={t('leftTabs.plc')} />
    </div>
  );
});
