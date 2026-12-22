export interface PointerGesture {
  readonly move: (event: PointerEvent) => void;
  readonly up: (event: PointerEvent) => void;
  /** `pointercancel` oder Fokusverlust des Fensters: Geste verwerfen. */
  readonly cancel: () => void;
}

/**
 * Verfolgt eine Mausgeste bis zum Loslassen bzw. Abbruch; danach kommt kein Aufruf mehr. Liefert die
 * Funktion zum vorzeitigen Abmelden.
 */
export function trackPointer(gesture: PointerGesture, target: EventTarget = window): () => void {
  const move = (event: Event): void => {
    gesture.move(event as PointerEvent);
  };
  const up = (event: Event): void => {
    stop();
    gesture.up(event as PointerEvent);
  };
  const cancel = (): void => {
    stop();
    gesture.cancel();
  };
  const listeners = [
    ['pointermove', move],
    ['pointerup', up],
    ['pointercancel', cancel],
    ['blur', cancel],
  ] as const;
  const stop = (): void => {
    for (const [type, listener] of listeners) target.removeEventListener(type, listener);
  };
  for (const [type, listener] of listeners) target.addEventListener(type, listener);
  return stop;
}
