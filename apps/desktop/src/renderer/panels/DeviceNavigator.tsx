import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildDeviceTree,
  createStateDesignationFormatter,
  getElectricalObjectIds,
} from '@ecad/core';
import type { DeviceTreeNode, DocumentState, EntityId } from '@ecad/core/contracts';
import { openAssignArticle } from '../articles/articlesUi';
import { pageLabelMap } from '../flows/pageLabels';
import { ArticleGroup } from './ArticleGroup';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu';

export interface DeviceNavigatorProps {
  readonly state: DocumentState | null;
  readonly language: 'de' | 'en';
  /** Springt zur Darstellung (Seite wechseln, auswählen, zentrieren). */
  readonly onReveal: (pageId: EntityId, objectId: EntityId) => void;
  readonly onNewDevice: () => void;
  readonly onRename: (deviceId: EntityId) => void;
  readonly onDelete: (deviceId: EntityId) => void;
  readonly onPlaceRepresentation: (deviceId: EntityId) => void;
}

/** Betriebsmittelbaum: nach Struktur (=/+) oder flach, mit Filter; Doppelklick springt zur Darstellung. */
export function DeviceNavigator(props: DeviceNavigatorProps) {
  const { t } = useTranslation();
  const { state, language } = props;
  const [grouping, setGrouping] = useState<'structure' | 'flat'>('structure');
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<EntityId | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; deviceId: EntityId } | null>(null);

  const tree = useMemo(() => {
    if (state === null) return [];
    const labels = pageLabelMap(state);
    return buildDeviceTree(state, {
      grouping,
      filter,
      language,
      formatDesignation: createStateDesignationFormatter(state),
      formatPageLabel: (pageId) => labels.get(pageId) ?? '',
    });
  }, [state, grouping, filter, language]);

  /** Ziel von Doppelklick und „Öffnen“: die Hauptdarstellung, sonst eine elektrische, sonst die erste. */
  const primary = (node: Extract<DeviceTreeNode, { type: 'device' }>) => {
    const reps = node.representations;
    const electrical = state === null ? [] : getElectricalObjectIds(state, node.deviceId);
    return (
      reps.find((r) => r.role === 'main') ??
      reps.find((r) => electrical.includes(r.objectId)) ??
      reps[0]
    );
  };

  const renderNode = (node: DeviceTreeNode, depth: number, key: string) => {
    const indent = { paddingLeft: `${String(8 + depth * 14)}px` };
    if (node.type === 'structure') {
      return (
        <li key={key}>
          <div className="tree-row group" style={indent} data-testid="device-group">
            {node.label}
          </div>
          <ul>
            {node.children.map((child, i) => renderNode(child, depth + 1, `${key}/${String(i)}`))}
          </ul>
        </li>
      );
    }
    const first = primary(node);
    return (
      <li key={node.deviceId}>
        <button
          type="button"
          className={`tree-row device${node.deviceId === selected ? ' selected' : ''}${node.placed ? '' : ' unplaced'}`}
          style={indent}
          data-testid="device-row"
          data-device-id={node.deviceId}
          data-device-label={node.label}
          data-placed={node.placed ? 'true' : 'false'}
          data-representations={node.representations.length}
          onClick={() => {
            setSelected(node.deviceId);
          }}
          onDoubleClick={() => {
            if (first !== undefined) props.onReveal(first.pageId, first.objectId);
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            setSelected(node.deviceId);
            setMenu({ x: event.clientX, y: event.clientY, deviceId: node.deviceId });
          }}
        >
          <span className="designation">
            {node.label === '' ? t('devices.unnamed') : node.label}
          </span>
          {node.description === '' ? null : <span className="page-title"> {node.description}</span>}
          {node.placed ? null : <span className="badge">{t('devices.unplaced')}</span>}
        </button>
        {node.representations.length === 0 ? null : (
          <ul>
            {node.representations.map((rep) => (
              <li key={rep.objectId}>
                <button
                  type="button"
                  className="tree-row representation"
                  style={{ paddingLeft: `${String(8 + (depth + 1) * 14)}px` }}
                  data-testid="device-representation"
                  data-object-id={rep.objectId}
                  data-page-id={rep.pageId}
                  onClick={() => {
                    setSelected(node.deviceId);
                  }}
                  onDoubleClick={() => {
                    props.onReveal(rep.pageId, rep.objectId);
                  }}
                >
                  <span className="page-title">
                    {rep.pageLabel} {rep.symbolName}
                    {rep.role === 'main' ? ` (${t('devices.main')})` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  const menuItems = (deviceId: EntityId): ContextMenuItem[] => {
    const device = tree.length === 0 ? undefined : deviceId;
    const hasRep = (() => {
      const find = (nodes: readonly DeviceTreeNode[]): boolean =>
        nodes.some((n) =>
          n.type === 'structure' ? find(n.children) : n.deviceId === device && n.placed,
        );
      return find(tree);
    })();
    return [
      {
        id: 'open',
        label: t('devices.open'),
        disabled: !hasRep,
        onSelect: () => {
          const find = (nodes: readonly DeviceTreeNode[]): void => {
            for (const n of nodes) {
              if (n.type === 'structure') find(n.children);
              else if (n.deviceId === deviceId) {
                const rep = primary(n);
                if (rep !== undefined) props.onReveal(rep.pageId, rep.objectId);
              }
            }
          };
          find(tree);
        },
      },
      {
        id: 'rename',
        label: t('devices.rename'),
        onSelect: () => {
          props.onRename(deviceId);
        },
      },
      {
        id: 'place',
        label: t('devices.placeRepresentation'),
        onSelect: () => {
          props.onPlaceRepresentation(deviceId);
        },
      },
      {
        id: 'assignArticle',
        label: t('articles.assign.button'),
        onSelect: () => {
          openAssignArticle([{ kind: 'device', id: deviceId }]);
        },
      },
      {
        id: 'delete',
        label: t('devices.delete'),
        separator: true,
        onSelect: () => {
          props.onDelete(deviceId);
        },
      },
    ];
  };

  return (
    <div className="device-navigator" data-testid="device-navigator">
      <div className="nav-buttons">
        <input
          type="search"
          data-testid="device-filter"
          placeholder={t('devices.filter')}
          aria-label={t('devices.filter')}
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
          }}
        />
        <select
          data-testid="device-grouping"
          aria-label={t('devices.grouping')}
          value={grouping}
          onChange={(event) => {
            setGrouping(event.target.value === 'flat' ? 'flat' : 'structure');
          }}
        >
          <option value="structure">{t('devices.byStructure')}</option>
          <option value="flat">{t('devices.flat')}</option>
        </select>
        <button
          type="button"
          data-testid="device-new"
          disabled={state === null}
          onClick={props.onNewDevice}
        >
          {t('devices.new')}
        </button>
        <button
          type="button"
          data-testid="device-delete"
          disabled={selected === null}
          onClick={() => {
            if (selected !== null) props.onDelete(selected);
          }}
        >
          {t('devices.delete')}
        </button>
      </div>
      <ul className="tree" data-testid="device-tree">
        {tree.length === 0 ? <li className="hint">{t('devices.none')}</li> : null}
        {tree.map((node, i) => renderNode(node, 0, String(i)))}
      </ul>
      {state === null ? null : <ArticleGroup state={state} onReveal={props.onReveal} />}
      {menu === null ? null : (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems(menu.deviceId)}
          onClose={() => {
            setMenu(null);
          }}
          testId="device-context-menu"
        />
      )}
    </div>
  );
}
