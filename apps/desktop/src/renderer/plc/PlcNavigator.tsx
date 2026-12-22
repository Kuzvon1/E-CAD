import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildPlcTree } from '@ecad/core';
import type { DocumentState, EntityId } from '@ecad/core/contracts';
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
export function PlcNavigator(props: PlcNavigatorProps) {
  const { t } = useTranslation();
  const { state, visible } = props;
  const [closed, setClosed] = useState<ReadonlySet<EntityId>>(new Set());
  const tree = useMemo(
    () => (state === null || !visible ? null : buildPlcTree(state)),
    [state, visible],
  );
  if (state === null) return <p className="hint">{t('navigator.emptyProject')}</p>;
  if (tree === null) return null;
  const indent = (depth: number) => ({ paddingLeft: `${String(8 + depth * 14)}px` });
  const toggled = (set: ReadonlySet<EntityId>, id: EntityId): Set<EntityId> => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };
  const reveal = (objectId: EntityId): void => {
    const object = state.pageObjects.get(objectId);
    if (object !== undefined) props.onReveal(object.pageId, objectId);
  };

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
      <ul className="tree">
        {tree.map((station) =>
          station.type !== 'station' ? null : (
            <li key={station.stationId ?? 'none'}>
              <button
                type="button"
                className="tree-row group"
                style={indent(0)}
                data-testid="navigator-plc-station"
                onDoubleClick={() => {
                  if (station.stationId !== null) {
                    props.onOpen({ type: 'station', id: station.stationId });
                  }
                }}
              >
                {station.stationId === null ? t('plc.noStation') : station.label}
              </button>
              <ul>
                {station.children.map((module) => {
                  if (module.type !== 'module') return null;
                  const expanded = !closed.has(module.moduleId);
                  return (
                    <li key={module.moduleId}>
                      <button
                        type="button"
                        className="tree-row device"
                        style={indent(1)}
                        data-testid="navigator-plc-module"
                        data-label={module.label}
                        aria-expanded={expanded}
                        onClick={(e) => {
                          if (e.detail <= 1) setClosed(toggled(closed, module.moduleId));
                        }}
                        onDoubleClick={() => {
                          setClosed(
                            (set) => new Set([...set].filter((i) => i !== module.moduleId)),
                          );
                          props.onOpen({ type: 'module', id: module.moduleId });
                        }}
                      >
                        <span className="designation">{module.label}</span>
                        <span className="page-title">
                          {' '}
                          {state.plcModules.get(module.moduleId)?.typeLabel}
                        </span>
                      </button>
                      {expanded ? (
                        <ul>
                          {module.children.map((channel) => {
                            if (channel.type !== 'channel') return null;
                            const first = channel.objectIds[0];
                            return (
                              <li key={channel.channelId}>
                                <button
                                  type="button"
                                  className={`tree-row representation plc-channel-node${first === undefined ? ' unplaced' : ''}`}
                                  style={indent(2)}
                                  data-testid="navigator-plc-channel"
                                  onDoubleClick={() => {
                                    if (first !== undefined) reveal(first);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' && first !== undefined) {
                                      e.preventDefault();
                                      reveal(first);
                                    }
                                  }}
                                >
                                  {channel.label}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </li>
          ),
        )}
      </ul>
    </div>
  );
}
