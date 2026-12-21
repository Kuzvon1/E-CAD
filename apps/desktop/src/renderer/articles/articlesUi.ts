import type { ArticleOwnerRef, EntityId } from '@ecad/core/contracts';

/**
 * Welches Artikelfenster offen ist. Kleiner externer Speicher (wie `useSyncExternalStore` ihn braucht),
 * damit jede Stelle der Oberfläche (Eigenschaften, Navigator, Leisten-/Kabel-/Typfenster, Menü) ohne
 * Prop-Kette ein Artikelfenster öffnen kann: `openAssignArticle(owners)` usw. Gerendert vom `ArticleHost`.
 */
export type ArticleWindowRequest =
  | { readonly kind: 'library'; readonly startImport?: boolean }
  | { readonly kind: 'projectArticles'; readonly highlightId?: EntityId }
  | { readonly kind: 'assign'; readonly owners: readonly ArticleOwnerRef[] };

type Listener = () => void;

let current: ArticleWindowRequest | null = null;
const listeners = new Set<Listener>();

function set(next: ArticleWindowRequest | null): void {
  current = next;
  for (const listener of [...listeners]) listener();
}

export const articlesUi = {
  getSnapshot: (): ArticleWindowRequest | null => current,
  subscribe: (listener: Listener): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  close: (): void => {
    set(null);
  },
};

/** Fenster „Artikelstamm“ (mit `startImport` direkt der Import-Assistent). */
export function openArticleLibrary(options?: { readonly startImport?: boolean }): void {
  set({ kind: 'library', ...(options?.startImport === true ? { startImport: true } : {}) });
}

/** Fenster „Projektartikel“ (Abgleich mit dem Stamm, unbenutzte entfernen), optional mit markiertem Artikel. */
export function openProjectArticles(highlightId?: EntityId): void {
  set({ kind: 'projectArticles', ...(highlightId === undefined ? {} : { highlightId }) });
}

/** Dialog „Artikel zuordnen“ für die gegebenen Besitzer (Betriebsmittel, Leisteneintrag, Typ, Brücke). */
export function openAssignArticle(owners: readonly ArticleOwnerRef[]): void {
  if (owners.length === 0) return;
  set({ kind: 'assign', owners });
}
