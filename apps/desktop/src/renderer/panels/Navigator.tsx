import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { buildPageTree, type PageTreeNode } from '@ecad/core';
import type { DocumentState, EntityId } from '@ecad/core/contracts';

export type NavSelection =
  | { readonly type: 'page'; readonly id: EntityId }
  | { readonly type: 'structure'; readonly id: EntityId; readonly aspect: 'function' | 'location' }
  | null;

export interface NavigatorProps {
  readonly state: DocumentState | null;
  readonly currentPageId: EntityId | null;
  readonly onOpenPage: (id: EntityId) => void;
  readonly onNewStructure: (aspect: 'function' | 'location', selection: NavSelection) => void;
  readonly onNewPage: (selection: NavSelection) => void;
  readonly onEdit: (selection: NavSelection) => void;
  readonly onDuplicate: (pageId: EntityId) => void;
  readonly onDelete: (selection: NavSelection) => void;
  /** M6: Bereich „Berichte“ unter dem Seitenbaum. */
  readonly reports?: ReactNode;
}

/** Seitenbaum (Navigator): Struktur =/+ und Seiten, abgeleitet aus dem Modell. */
export function Navigator(props: NavigatorProps) {
  const { t } = useTranslation();
  const { state } = props;
  const [selection, setSelection] = useState<NavSelection>(null);
  const tree = useMemo(() => (state === null ? null : buildPageTree(state)), [state]);

  const renderNode = (node: PageTreeNode, depth: number) => {
    const indent = { paddingLeft: `${String(8 + depth * 14)}px` };
    if (node.type === 'page') {
      const selected = selection?.type === 'page' && selection.id === node.pageId;
      return (
        <li key={node.key}>
          <button
            type="button"
            className={`tree-row page${selected ? ' selected' : ''}${
              node.pageId === props.currentPageId ? ' current' : ''
            }`}
            style={indent}
            data-testid="nav-page"
            data-page-id={node.pageId}
            aria-current={node.pageId === props.currentPageId ? 'page' : undefined}
            onClick={() => {
              setSelection({ type: 'page', id: node.pageId });
            }}
            onDoubleClick={() => {
              props.onOpenPage(node.pageId);
            }}
          >
            <span className="designation">{node.designation}</span>
            {node.title === '' ? null : <span className="page-title"> {node.title}</span>}
          </button>
        </li>
      );
    }
    if (node.type === 'unassigned') {
      return (
        <li key={node.key}>
          <div className="tree-row group" style={indent} data-testid="nav-unassigned">
            {t('navigator.unassigned')}
          </div>
          <ul>{node.children.map((child) => renderNode(child, depth + 1))}</ul>
        </li>
      );
    }
    const selected = selection?.type === 'structure' && selection.id === node.nodeId;
    return (
      <li key={node.key}>
        <button
          type="button"
          className={`tree-row structure${selected ? ' selected' : ''}`}
          style={indent}
          data-testid="nav-structure"
          data-node-id={node.nodeId}
          onClick={() => {
            setSelection({ type: 'structure', id: node.nodeId, aspect: node.type });
          }}
        >
          <span className="designation">{node.designation}</span>
          {node.description === '' ? null : <span className="page-title"> {node.description}</span>}
        </button>
        <ul>{node.children.map((child) => renderNode(child, depth + 1))}</ul>
      </li>
    );
  };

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
      <div className="tree" data-testid="page-tree">
        {tree === null ? (
          <p className="hint">{t('navigator.emptyProject')}</p>
        ) : (
          <ul className="root">{tree.roots.map((node) => renderNode(node, 0))}</ul>
        )}
      </div>
      {props.reports}
    </aside>
  );
}
