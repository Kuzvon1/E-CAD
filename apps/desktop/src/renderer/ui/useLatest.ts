import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Hält den jeweils neuesten Wert für Ereignisbehandler, ohne Effekte neu aufzubauen. */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
