/** Reiterleiste über der Zeichenfläche (ADR 0099): `nextTab`, `previousTab`, `closeTab`. */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { buildPageTree, type PageTreeNode } from '@ecad/core';
import type { DocumentState, EntityId, PageTabs } from '@ecad/core/contracts';
import type { EditorController } from '../editor/EditorController';
import { onOutputRequest, type OutputHostProps } from '../output/outputHost';
import { focusCanvas } from '../ui/areas';
import { ContextMenu } from '../ui/ContextMenu';
import { nextIndex } from '../ui/roving';
import { EmptyPageTabs } from './pageTabs';
import './pageTabs.css';

export interface PageTabsBarProps extends OutputHostProps {
  readonly state: DocumentState | null;
}

/** Beschriftung je Seite wie im Seitenbaum. */
function pageLabels(state: DocumentState): ReadonlyMap<EntityId, string> {
  const labels = new Map<EntityId, string>();
  const visit = (node: PageTreeNode): void => {
    if (node.type === 'page') {
      labels.set(node.pageId, `${node.designation} ${node.title}`.trim());
    } else {
      for (const child of node.children) visit(child);
    }
  };
  for (const node of buildPageTree(state).roots) visit(node);
  return labels;
}

const noSubscription = (): (() => void) => () => undefined;

export function PageTabsBar({ controller, state }: PageTabsBarProps) {
  const { t } = useTranslation();
  const tabs: PageTabs = useSyncExternalStore(
    controller?.subscribeStatus ?? noSubscription,
    () => controller?.getStatus().tabs ?? EmptyPageTabs,
  );
  useTabCommands(controller);
  // Mit einem Reiter gibt es nichts zu wählen; die Zeichenfläche behält ihre ganze Höhe.
  const visible = controller !== null && state !== null && tabs.tabs.length > 1;
  const pages = state?.pages;
  const nodes = state?.structureNodes;
  const labels = useMemo(
    () => (state === null || !visible ? new Map<EntityId, string>() : pageLabels(state)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nur Seiten und Struktur ändern die Beschriftung
    [pages, nodes, visible],
  );
  const list = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; pageId: EntityId } | null>(null);
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tabs.activePageId, tabs.tabs.length]);
  if (!visible) return null;

  const tabElement = (pageId: EntityId | null): HTMLElement | null =>
    list.current?.querySelector<HTMLElement>(`[data-page-id="${pageId ?? ''}"]`) ?? null;
  /** Nach dem Schließen mit der Tastatur liegt der Fokus auf dem neuen aktiven Reiter. */
  const closeFocused = (pageId: EntityId): void => {
    controller.closeTab(pageId);
    const active = controller.tabs.activePageId;
    requestAnimationFrame(() => {
      if (controller.tabs.tabs.length > 1) tabElement(active)?.focus();
      else focusCanvas();
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const focused = (event.target as HTMLElement).dataset['pageId'];
    const index = tabs.tabs.findIndex((tab) => tab.pageId === focused);
    if (index < 0) return;
    const next = nextIndex(event.key, index, tabs.tabs.length, 'horizontal');
    const tab = next === null ? undefined : tabs.tabs[next];
    if (tab !== undefined) {
      controller.setPage(tab.pageId);
      tabElement(tab.pageId)?.focus();
    } else if (event.key === 'Delete' && focused !== undefined) {
      closeFocused(focused);
    } else if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    } else if (focused !== undefined) {
      controller.setPage(focused);
    }
    // Die Zeichenfläche darf auf diese Taste nicht reagieren.
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <>
      <div
        ref={list}
        className="page-tabs"
        role="tablist"
        aria-label={t('navigator.title')}
        data-testid="page-tabs"
        onKeyDown={onKeyDown}
        onWheel={(event) => {
          event.currentTarget.scrollLeft += event.deltaY + event.deltaX;
        }}
      >
        {tabs.tabs.map((tab) => {
          const active = tab.pageId === tabs.activePageId;
          const label = labels.get(tab.pageId) ?? '';
          return (
            <button
              key={tab.pageId}
              type="button"
              role="tab"
              aria-selected={active}
              aria-keyshortcuts="Delete"
              tabIndex={active ? 0 : -1}
              className={active ? 'page-tab active' : 'page-tab'}
              data-testid="page-tab"
              data-page-id={tab.pageId}
              title={label}
              onClick={(event) => {
                controller.setPage(tab.pageId);
                // Nach einem Mausklick gelten die Tasten wieder der Zeichnung (`Entf` löscht dort).
                if (event.detail > 0) focusCanvas();
              }}
              onMouseDown={(event) => {
                if (event.button === 1) event.preventDefault();
              }}
              onAuxClick={(event) => {
                if (event.button === 1) controller.closeTab(tab.pageId);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                const box = event.currentTarget.getBoundingClientRect();
                const pointer = event.clientX !== 0 || event.clientY !== 0;
                setMenu({
                  x: pointer ? event.clientX : box.left,
                  y: pointer ? event.clientY : box.bottom,
                  pageId: tab.pageId,
                });
              }}
            >
              <span className="page-tab-label">{label}</span>
              {/* Nur für die Maus; Tastatur: `Entf`, Kontextmenü oder `Strg+F4`. */}
              <span
                className="page-tab-close"
                aria-hidden="true"
                title={t('tabs.close')}
                data-testid="page-tab-close"
                onClick={(event) => {
                  event.stopPropagation();
                  controller.closeTab(tab.pageId);
                }}
              >
                ×
              </span>
            </button>
          );
        })}
      </div>
      {menu === null ? null : (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          testId="page-tabs-menu"
          items={[
            {
              id: 'closeTab',
              label: t('tabs.close'),
              onSelect: () => {
                controller.closeTab(menu.pageId);
              },
            },
            {
              id: 'closeOtherTabs',
              label: t('tabs.closeOthers'),
              onSelect: () => {
                controller.closeOtherTabs(menu.pageId);
              },
            },
          ]}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
    </>
  );
}

/** Menüpunkte unter „Ansicht“ (`Strg+Tab`, `Strg+Umschalt+Tab`, `Strg+F4`). */
function useTabCommands(controller: EditorController | null): void {
  useEffect(
    () =>
      onOutputRequest((request) => {
        if (controller === null) return;
        if (request.type === 'nextTab') controller.stepTab(1);
        else if (request.type === 'previousTab') controller.stepTab(-1);
        else if (request.type === 'closeTab') {
          const active = controller.tabs.activePageId;
          if (active !== null) controller.closeTab(active);
        }
      }),
    [controller],
  );
}
