/** Regeln der Reiter (ADR 0099), rein: Ein Reiter ist nur eine Merkstelle aus Seite, Kamera und Auswahl. */
import { PageTabLimits } from '@ecad/core/contracts';
import type {
  EntityId,
  PageTab,
  PageTabAction,
  PageTabs,
  ReducePageTabs,
} from '@ecad/core/contracts';

export const EmptyPageTabs: PageTabs = { tabs: [], activePageId: null, recent: [] };

const newTab = (pageId: EntityId): PageTab => ({ pageId, camera: null, selectedIds: [] });

const front = (recent: readonly EntityId[], pageId: EntityId): readonly EntityId[] => [
  pageId,
  ...recent.filter((id) => id !== pageId),
];

const has = (state: PageTabs, pageId: EntityId): boolean =>
  state.tabs.some((tab) => tab.pageId === pageId);

function activate(state: PageTabs, pageId: EntityId): PageTabs {
  if (state.activePageId === pageId || !has(state, pageId)) return state;
  return { ...state, activePageId: pageId, recent: front(state.recent, pageId) };
}

function open(state: PageTabs, pageId: EntityId, where: 'current' | 'new'): PageTabs {
  if (has(state, pageId)) return activate(state, pageId);
  const index = state.tabs.findIndex((tab) => tab.pageId === state.activePageId);
  const tabs = [...state.tabs];
  let recent = state.recent;
  if (where === 'current' && index >= 0) {
    recent = recent.filter((id) => id !== state.activePageId);
    tabs[index] = newTab(pageId);
  } else {
    tabs.splice(index < 0 ? tabs.length : index + 1, 0, newTab(pageId));
  }
  recent = front(recent, pageId);
  if (tabs.length > PageTabLimits.maxTabs) {
    const oldest = recent.at(-1);
    recent = recent.slice(0, -1);
    return { tabs: tabs.filter((tab) => tab.pageId !== oldest), activePageId: pageId, recent };
  }
  return { tabs, activePageId: pageId, recent };
}

/** `tabs` und `recent` ohne die entfallenen; war der aktive dabei, kommt der zuletzt benutzte nach vorn. */
function keepOnly(state: PageTabs, keep: (pageId: EntityId) => boolean): PageTabs {
  const tabs = state.tabs.filter((tab) => keep(tab.pageId));
  if (tabs.length === state.tabs.length) return state;
  const recent = state.recent.filter(keep);
  const active =
    state.activePageId !== null && keep(state.activePageId)
      ? state.activePageId
      : (recent[0] ?? tabs[0]?.pageId ?? null);
  return { tabs, activePageId: active, recent: active === null ? recent : front(recent, active) };
}

function remember(state: PageTabs, action: Extract<PageTabAction, { type: 'remember' }>): PageTabs {
  if (state.activePageId === null) return state;
  return {
    ...state,
    tabs: state.tabs.map((tab) =>
      tab.pageId === state.activePageId
        ? { pageId: tab.pageId, camera: action.camera, selectedIds: action.selectedIds }
        : tab,
    ),
  };
}

export const reducePageTabs: ReducePageTabs = (state, action) => {
  switch (action.type) {
    case 'open':
      return open(state, action.pageId, action.where);
    case 'activate':
      return activate(state, action.pageId);
    case 'close':
      return state.tabs.length <= 1 ? state : keepOnly(state, (id) => id !== action.pageId);
    case 'closeOthers':
      return has(state, action.pageId) ? keepOnly(state, (id) => id === action.pageId) : state;
    case 'step': {
      const count = state.tabs.length;
      const index = state.tabs.findIndex((tab) => tab.pageId === state.activePageId);
      const next = state.tabs[(index + action.direction + count) % count];
      return next === undefined ? state : activate(state, next.pageId);
    }
    case 'move': {
      const from = state.tabs.findIndex((tab) => tab.pageId === action.pageId);
      const to = Math.max(0, Math.min(state.tabs.length - 1, action.toIndex));
      const moved = state.tabs[from];
      if (moved === undefined || from === to) return state;
      const tabs = state.tabs.filter((tab) => tab !== moved);
      tabs.splice(to, 0, moved);
      return { ...state, tabs };
    }
    case 'remember':
      return remember(state, action);
    case 'prune': {
      const pruned = keepOnly(state, (id) => action.pageIds.has(id));
      if (pruned.tabs.length > 0 || action.fallback === null) return pruned;
      return open(EmptyPageTabs, action.fallback, 'new');
    }
  }
};
