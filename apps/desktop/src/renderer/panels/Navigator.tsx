import { memo, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { buildPageTree, type PageTreeNode } from '@ecad/core';
import type { DocumentState, EntityId } from '@ecad/core/contracts';
import { ContextMenu } from '../ui/ContextMenu';
import { useToggleSet } from '../ui/useToggleSet';
import { VirtualTree, type TreeRow } from '../ui/VirtualTree';

export type NavSelection =
  | { readonly type: 'page'; readonly id: EntityId }
  | { readonly type: 'structure'; readonly id: EntityId; readonly aspect: 'function' | 'location' }
  | null;

export interface NavigatorProps {
  readonly state: DocumentState | null;
  readonly currentPageId: EntityId | null;
  readonly onOpenPage: (id: EntityId) => void;
  /** M15: Mittelklick, `Strg`+Klick oder Kontextmenü (ADR 0099). */
  readonly onOpenInNewTab: (id: EntityId) => void;
  readonly onNewStructure: (aspect: 'function' | 'location', selection: NavSelection) => void;
  readonly onNewPage: (selection: NavSelection) => void;
  readonly onEdit: (selection: NavSelection) => void;
  readonly onDuplicate: (pageId: EntityId) => void;
  readonly onDelete: (selection: NavSelection) => void;
  /** M6: Bereich „Berichte“ unter dem Seitenbaum. */
  readonly reports?: ReactNode;
}

/** Seitenbaum (Navigator): Struktur =/+ und Seiten, abgeleitet aus dem Modell. */
export const Navigator = memo(function Navigator(props: NavigatorProps) {
  const { t } = useTranslation();
  const { state } = props;
  const [selection, setSelection] = useState<NavSelection>(null);
  const tree = useMemo(() => (state === null ? null : buildPageTree(state)), [state]);

  const [closed, toggle] = useToggleSet();
  const [menu, setMenu] = useState<{ x: number; y: number; pageId: EntityId } | null>(null);

  const rows: TreeRow[] = [];
  const addNode = (node: PageTreeNode, level: number): void => {
    if (node.type === 'page') {
      const selected = selection?.type === 'page' && selection.id === node.pageId;
      const open = (): void => {
        props.onOpenPage(node.pageId);
      };
      const openInNewTab = (): void => {
        setSelection({ type: 'page', id: node.pageId });
        props.onOpenInNewTab(node.pageId);
      };
      rows.push({
        id: node.key,
        level,
        text: `${node.designation} ${node.title}`,
        selected,
        onActivate: () => {
          setSelection({ type: 'page', id: node.pageId });
          open();
        },
        render: (item) => (
          <button
            {...item}
            type="button"
            className={`tree-row page${selected ? ' selected' : ''}${
              node.pageId === props.currentPageId ? ' current' : ''
            }`}
            data-testid="nav-page"
            data-page-id={node.pageId}
            aria-current={node.pageId === props.currentPageId ? 'page' : undefined}
            onClick={(event) => {
              if (event.ctrlKey || event.metaKey) openInNewTab();
              else setSelection({ type: 'page', id: node.pageId });
            }}
            onDoubleClick={(event) => {
              if (!event.ctrlKey && !event.metaKey) open();
            }}
            // Ohne das begänne die mittlere Taste das Rollen mit der Maus.
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault();
            }}
            onAuxClick={(event) => {
              if (event.button === 1) openInNewTab();
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              setSelection({ type: 'page', id: node.pageId });
              const box = event.currentTarget.getBoundingClientRect();
              // Von der Tastatur (Umschalt+F10) kommt keine Zeigerposition.
              const pointer = event.clientX !== 0 || event.clientY !== 0;
              setMenu({
                x: pointer ? event.clientX : box.left + 24,
                y: pointer ? event.clientY : box.bottom,
                pageId: node.pageId,
              });
            }}
          >
            <span className="designation">{node.designation}</span>
            {node.title === '' ? null : <span className="page-title"> {node.title}</span>}
          </button>
        ),
      });
      return;
    }
    const expandable = node.children.length > 0;
    const expanded = expandable && !closed.has(node.key);
    const toggleNode = (): void => {
      toggle(node.key);
    };
    if (node.type === 'unassigned') {
      rows.push({
        id: node.key,
        level,
        text: t('navigator.unassigned'),
        expanded,
        onToggle: toggleNode,
        render: (item) => (
          <div {...item} className="tree-row group" data-testid="nav-unassigned">
            {t('navigator.unassigned')}
          </div>
        ),
      });
    } else {
      const selected = selection?.type === 'structure' && selection.id === node.nodeId;
      rows.push({
        id: node.key,
        level,
        text: node.designation,
        selected,
        ...(expandable ? { expanded } : {}),
        onToggle: toggleNode,
        render: (item) => (
          <button
            {...item}
            type="button"
            className={`tree-row structure${selected ? ' selected' : ''}`}
            data-testid="nav-structure"
            data-node-id={node.nodeId}
            onClick={() => {
              setSelection({ type: 'structure', id: node.nodeId, aspect: node.type });
            }}
          >
            <span className="designation">{node.designation}</span>
            {node.description === '' ? null : (
              <span className="page-title"> {node.description}</span>
            )}
          </button>
        ),
      });
    }
    if (expanded) for (const child of node.children) addNode(child, level + 1);
  };
  for (const node of tree?.roots ?? []) addNode(node, 1);

  const hasSelection = selection !== null;
  return (
    <aside className="navigator" data-testid="navigator" aria-label={t('navigator.title')}>
      <header>
        <h2>{t('navigator.title')}</h2>
      </header>
      <div className="nav-buttons">
        <button
          type="button"
          data-testid="nav-new-function"
          disabled={state === null}
          onClick={() => {
            props.onNewStructure('function', selection);
          }}
        >
          {t('navigator.newFunction')}
        </button>
        <button
          type="button"
          data-testid="nav-new-location"
          disabled={state === null}
          onClick={() => {
            props.onNewStructure('location', selection);
          }}
        >
          {t('navigator.newLocation')}
        </button>
        <button
          type="button"
          data-testid="nav-new-page"
          disabled={state === null}
          onClick={() => {
            props.onNewPage(selection);
          }}
        >
          {t('navigator.newPage')}
        </button>
        <button
          type="button"
          data-testid="nav-edit"
          disabled={!hasSelection}
          onClick={() => {
            props.onEdit(selection);
          }}
        >
          {t('navigator.edit')}
        </button>
        <button
          type="button"
          data-testid="nav-duplicate"
          disabled={selection?.type !== 'page'}
          onClick={() => {
            if (selection?.type === 'page') props.onDuplicate(selection.id);
          }}
        >
          {t('navigator.duplicate')}
        </button>
        <button
          type="button"
          data-testid="nav-delete"
          disabled={!hasSelection}
          onClick={() => {
            props.onDelete(selection);
          }}
        >
          {t('navigator.delete')}
        </button>
      </div>
      <VirtualTree
        rows={rows}
        label={t('navigator.title')}
        testId="page-tree"
        empty={tree === null ? <p className="hint">{t('navigator.emptyProject')}</p> : null}
      />
      {props.reports}
      {menu === null ? null : (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          testId="page-tree-menu"
          items={[
            {
              id: 'openInNewTab',
              label: t('tabs.openInNew'),
              onSelect: () => {
                props.onOpenInNewTab(menu.pageId);
              },
            },
          ]}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
    </aside>
  );
});
