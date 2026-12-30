import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildDeviceTree,
  createStateDesignationFormatter,
  getDeviceStock,
  getElectricalObjectIds,
} from '@ecad/core';
import type { DeviceTreeNode, DocumentState, EntityId, SymbolCatalog } from '@ecad/core/contracts';
import { openAssignArticle } from '../articles/articlesUi';
import { deviceFunctions, type DeviceFunctions } from '../deviceInsert/functionSteps';
import { pageLabelMap } from '../flows/pageLabels';
import { setDraggedFunction } from '../symbols/dragState';
import { ArticleGroup } from './ArticleGroup';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu';
import { useToggleSet } from '../ui/useToggleSet';
import { VirtualTree, type TreeRow } from '../ui/VirtualTree';
import '../deviceInsert/deviceInsert.css';

export interface DeviceNavigatorProps {
  readonly state: DocumentState | null;
  readonly language: 'de' | 'en';
  /** Springt zur Darstellung (Seite wechseln, auswählen, zentrieren). */
  readonly onReveal: (pageId: EntityId, objectId: EntityId) => void;
  readonly onNewDevice: () => void;
  readonly onRename: (deviceId: EntityId) => void;
  readonly onDelete: (deviceId: EntityId) => void;
  readonly onPlaceRepresentation: (deviceId: EntityId) => void;
  /** M14: Schaltzeichen für freie Funktionen; ohne Katalog zeigt die Liste nur Darstellungen. */
  readonly catalog?: SymbolCatalog;
  /** M14: genau diese freie Funktion an den Zeiger hängen (`FunctionStep.key`). */
  readonly onPlaceFunction?: (deviceId: EntityId, key: string) => void;
  /** M14: alle freien Funktionen der Reihe nach setzen. */
  readonly onPlaceRemaining?: (deviceId: EntityId) => void;
}

/** Trägt ein zugeordneter Artikel (oder sein Zubehör) Funktionen? Rechnet noch keine Belegung. */
function hasStock(state: DocumentState, deviceId: EntityId): boolean {
  const relevant = state.getAssignmentIds({ kind: 'device', id: deviceId }).some((id) => {
    const assignment = state.articleAssignments.get(id);
    const article = assignment === undefined ? undefined : state.articles.get(assignment.articleId);
    return (article?.functions?.length ?? 0) > 0 || (article?.accessories.length ?? 0) > 0;
  });
  return relevant && getDeviceStock(state, deviceId) !== null;
}

/** Betriebsmittelbaum: nach Struktur (=/+) oder flach, mit Filter; Doppelklick springt zur Darstellung. */
export const DeviceNavigator = memo(function DeviceNavigator(props: DeviceNavigatorProps) {
  const { t } = useTranslation();
  const { state, language } = props;
  const [grouping, setGrouping] = useState<'structure' | 'flat'>('structure');
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<EntityId | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; deviceId: EntityId } | null>(null);

  /** Vom Ausgangszustand abweichende Knoten: Geräte mit Vorrat sind anfangs zu, alles andere ist offen. */
  const [toggled, toggle] = useToggleSet();

  const { catalog } = props;
  // Ob ein Gerät einen Vorrat hat, ändert sich beim Zeichnen nicht: nur nach Artikeln und Einstellungen neu fragen.
  const stockCache = useMemo(
    () => new Map<EntityId, boolean>(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- andere Daten = neuer Zwischenspeicher
    [
      state?.articles,
      state?.articleAssignments,
      state?.settings,
      state?.terminalStrips,
      state?.cables,
      state?.plcModules,
    ],
  );
  // Die Belegung gilt je Stand und wird erst für aufgeklappte Geräte gerechnet.
  const functionCache = useMemo(
    () => new Map<EntityId, DeviceFunctions | null>(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- neuer Stand = neuer Zwischenspeicher
    [state, catalog],
  );
  const stocked = (deviceId: EntityId): boolean => {
    if (state === null || catalog === undefined) return false;
    let known = stockCache.get(deviceId);
    if (known === undefined) {
      known = hasStock(state, deviceId);
      stockCache.set(deviceId, known);
    }
    return known;
  };
  const functionsOf = (deviceId: EntityId): DeviceFunctions | null => {
    if (state === null || catalog === undefined || !stocked(deviceId)) return null;
    let known = functionCache.get(deviceId);
    if (known === undefined) {
      known = deviceFunctions(state, deviceId, catalog);
      functionCache.set(deviceId, known);
    }
    return known;
  };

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

  const rows: TreeRow[] = [];
  const addNode = (node: DeviceTreeNode, level: number, key: string): void => {
    if (node.type === 'structure') {
      const expanded = !toggled.has(key);
      rows.push({
        id: key,
        level,
        text: node.label,
        expanded,
        onToggle: () => {
          toggle(key);
        },
        render: (item) => (
          <div {...item} className="tree-row group" data-testid="device-group">
            {node.label}
          </div>
        ),
      });
      if (expanded) {
        node.children.forEach((child, i) => {
          addNode(child, level + 1, `${key}/${String(i)}`);
        });
      }
      return;
    }
    const withStock = stocked(node.deviceId);
    const expandable = withStock || node.representations.length > 0;
    const expanded = expandable && toggled.has(node.deviceId) === withStock;
    const activate = (): void => {
      const first = primary(node);
      if (first !== undefined) props.onReveal(first.pageId, first.objectId);
    };
    rows.push({
      id: node.deviceId,
      level,
      text: node.label,
      selected: node.deviceId === selected,
      ...(expandable ? { expanded } : {}),
      onToggle: () => {
        toggle(node.deviceId);
      },
      onActivate: activate,
      render: (item) => (
        <button
          {...item}
          type="button"
          className={`tree-row device${node.deviceId === selected ? ' selected' : ''}${node.placed ? '' : ' unplaced'}`}
          data-testid="device-row"
          data-device-id={node.deviceId}
          data-device-label={node.label}
          data-placed={node.placed ? 'true' : 'false'}
          data-representations={node.representations.length}
          onClick={() => {
            setSelected(node.deviceId);
          }}
          onDoubleClick={activate}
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
      ),
    });
    if (!expanded) return;
    const functions = functionsOf(node.deviceId);
    const duplicates = new Set(functions?.occupancy.stock.duplicateNames);
    const duplicateHint = (names: readonly string[]) =>
      names.some((name) => duplicates.has(name)) ? (
        <span className="badge newer" data-testid="function-duplicate">
          {t('deviceFunctions.duplicate')}
        </span>
      ) : null;
    const drawnNames = new Map<EntityId, string[]>();
    for (const { drawn } of functions?.occupancy.drawn ?? []) {
      const list = drawnNames.get(drawn.objectId) ?? [];
      list.push(drawn.names.join('/'));
      drawnNames.set(drawn.objectId, list);
    }
    // Mit Vorrat in Zeichenreihenfolge (Seite, x, y), danach Darstellungen ohne Anschlüsse.
    const order = new Map([...drawnNames.keys()].map((id, i) => [id, i]));
    const rank = (id: EntityId): number => order.get(id) ?? order.size;
    const representations =
      functions === null
        ? node.representations
        : [...node.representations].sort((a, b) => rank(a.objectId) - rank(b.objectId));
    for (const rep of representations) {
      const names = drawnNames.get(rep.objectId);
      const reveal = (): void => {
        props.onReveal(rep.pageId, rep.objectId);
      };
      rows.push({
        id: rep.objectId,
        level: level + 1,
        text: names === undefined ? rep.pageLabel : names.join(' '),
        onActivate: reveal,
        render: (item) => (
          <button
            {...item}
            type="button"
            className="tree-row representation"
            data-testid="device-representation"
            data-object-id={rep.objectId}
            data-page-id={rep.pageId}
            title={
              names === undefined
                ? undefined
                : `${rep.symbolName} ${names.join(' ')} – ${t('deviceFunctions.drawnAt', { place: rep.pageLabel })}`
            }
            onClick={() => {
              setSelected(node.deviceId);
            }}
            onDoubleClick={reveal}
          >
            {names === undefined ? null : <span className="function-names">{names.join(' ')}</span>}
            <span className="page-title">
              {rep.pageLabel} {rep.symbolName}
              {rep.role === 'main' ? ` (${t('devices.main')})` : ''}
            </span>
            {names === undefined ? null : duplicateHint(names.flatMap((n) => n.split('/')))}
          </button>
        ),
      });
    }
    for (const step of functions?.steps ?? []) {
      const names = step.names.map((n) => n.join('/')).join(' ');
      const drawable = step.symbol !== null;
      const place = (): void => {
        if (drawable) props.onPlaceFunction?.(node.deviceId, step.key);
      };
      rows.push({
        id: `free:${step.key}`,
        level: level + 1,
        text: names,
        onActivate: place,
        render: (item) => (
          <button
            {...item}
            type="button"
            className="tree-row free-function"
            data-testid="device-free-function"
            data-names={names}
            aria-disabled={!drawable}
            title={drawable ? t('deviceFunctions.dragHint') : t('articles.functions.noSymbol')}
            draggable={drawable}
            onClick={() => {
              setSelected(node.deviceId);
            }}
            onDoubleClick={place}
            onDragStart={(event) => {
              event.dataTransfer.setData('application/x-ecad-function', step.key);
              event.dataTransfer.effectAllowed = 'copy';
              setDraggedFunction({ deviceId: node.deviceId, key: step.key });
            }}
            onDragEnd={() => {
              setDraggedFunction(null);
            }}
          >
            <span className="function-names">{names}</span>
            <span className="badge">
              {drawable ? t('deviceFunctions.free') : t('articles.functions.noSymbol')}
            </span>
            {t(`functions.${step.fn.kind}`)}
            {step.fn.text === undefined ? null : ` (${step.fn.text})`}
            {duplicateHint(step.names.flat())}
          </button>
        ),
      });
    }
  };
  tree.forEach((node, i) => {
    addNode(node, 1, String(i));
  });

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
      ...(stocked(deviceId)
        ? [
            {
              id: 'placeRemaining',
              label: t('deviceInsert.placeRemaining'),
              onSelect: () => {
                props.onPlaceRemaining?.(deviceId);
              },
            },
          ]
        : []),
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
      <VirtualTree
        rows={rows}
        label={t('leftTabs.devices')}
        testId="device-tree"
        empty={<p className="hint">{t('devices.none')}</p>}
      />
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
});
