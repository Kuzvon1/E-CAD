import { useEffect, useRef, type RefObject } from 'react';

/**
 * Nicht modales Fenster: beim Öffnen den Fokus auf seinen Schließen-Knopf (damit Esc wirkt), beim Schließen
 * zurück an den Auslöser.
 */
export function useRegionFocus(open: boolean): RefObject<HTMLButtonElement | null> {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    ref.current?.focus({ preventScroll: true });
    return () => {
      queueMicrotask(() => {
        const active = document.activeElement;
        if (active !== null && active !== document.body) return;
        if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
      });
    };
  }, [open]);
  return ref;
}
