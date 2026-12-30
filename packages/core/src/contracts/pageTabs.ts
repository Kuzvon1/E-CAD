import type { EntityId } from './document';
import type { Camera } from './render';

/**
 * Reiter über der Zeichenfläche (M15). Entscheidung: docs/adr/0099-reiter.md. Ein Reiter ist nur eine Merkstelle: Es
 * gibt weiter eine Zeichenfläche, eine Display-Liste und einen Undo-Verlauf. Nichts davon wird gespeichert.
 */
export interface PageTab {
  readonly pageId: EntityId;
  /** `null` = einpassen (noch nie gezeigt). */
  readonly camera: Camera | null;
  readonly selectedIds: readonly EntityId[];
}

/** Höchstens ein Reiter je Seite. Leer nur ohne Projekt oder ohne Seiten. */
export interface PageTabs {
  readonly tabs: readonly PageTab[];
  readonly activePageId: EntityId | null;
  /** Zuletzt benutzte zuerst; bestimmt, welcher Reiter nach dem Schließen vorn liegt. */
  readonly recent: readonly EntityId[];
}

export const PageTabLimits = { maxTabs: 20 } as const;

export type PageTabAction =
  /** `current`: im aktiven Reiter; `new`: dahinter. Ist die Seite schon offen, wird ihr Reiter aktiv. */
  | { readonly type: 'open'; readonly pageId: EntityId; readonly where: 'current' | 'new' }
  | { readonly type: 'activate'; readonly pageId: EntityId }
  /** Der letzte Reiter lässt sich nicht schließen. */
  | { readonly type: 'close'; readonly pageId: EntityId }
  | { readonly type: 'closeOthers'; readonly pageId: EntityId }
  | { readonly type: 'step'; readonly direction: 1 | -1 }
  | { readonly type: 'move'; readonly pageId: EntityId; readonly toIndex: number }
  /** Sicht des aktiven Reiters festhalten, vor jedem Wechsel. */
  | {
      readonly type: 'remember';
      readonly camera: Camera;
      readonly selectedIds: readonly EntityId[];
    }
  /** Seiten gelöscht oder Projekt gewechselt; `fallback` = erste Seite. */
  | {
      readonly type: 'prune';
      readonly pageIds: ReadonlySet<EntityId>;
      readonly fallback: EntityId | null;
    };

/** Rein (Desktop, `renderer/tabs`). Über `maxTabs` entfällt der am längsten unbenutzte Reiter. */
export type ReducePageTabs = (state: PageTabs, action: PageTabAction) => PageTabs;
