import type { ClipboardPayload, Unsubscribe } from '@ecad/core/contracts';

/**
 * Zwischenablage im Speicher des Renderers (ADR 0017). Überlebt Seiten- und Projektwechsel, weil sie
 * außerhalb des Dokumentmodells liegt und das Payload selbsttragend ist.
 */
export class ClipboardStore {
  #payload: ClipboardPayload | null = null;
  readonly #listeners = new Set<() => void>();

  get(): ClipboardPayload | null {
    return this.#payload;
  }

  set(payload: ClipboardPayload | null): void {
    this.#payload = payload;
    for (const listener of [...this.#listeners]) listener();
  }

  /** Für `useSyncExternalStore`. */
  readonly subscribe = (listener: () => void): Unsubscribe => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): ClipboardPayload | null => this.#payload;
}
