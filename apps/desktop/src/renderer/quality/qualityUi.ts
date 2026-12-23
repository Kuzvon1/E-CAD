/** Welches Fenster der Qualitätsfunktionen (M10) offen ist. Muster wie articles/articlesUi.ts. */
export interface QualityRequest {
  readonly kind: 'ruleSettings' | 'revisions';
}

let request: QualityRequest | null = null;
const listeners = new Set<() => void>();

function set(next: QualityRequest | null): void {
  request = next;
  for (const listener of listeners) listener();
}

export const qualityUi = {
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: (): QualityRequest | null => request,
  openRuleSettings: (): void => {
    set({ kind: 'ruleSettings' });
  },
  openRevisions: (): void => {
    set({ kind: 'revisions' });
  },
  close: (): void => {
    set(null);
  },
};
