/** Ob der Übersetzungsmanager offen ist. Muster wie quality/qualityUi.ts. */
export interface TranslationsRequest {
  readonly kind: 'manager';
}

let request: TranslationsRequest | null = null;
const listeners = new Set<() => void>();

function set(next: TranslationsRequest | null): void {
  request = next;
  for (const listener of listeners) listener();
}

export const translationsUi = {
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: (): TranslationsRequest | null => request,
  openManager: (): void => {
    set({ kind: 'manager' });
  },
  close: (): void => {
    set(null);
  },
};
