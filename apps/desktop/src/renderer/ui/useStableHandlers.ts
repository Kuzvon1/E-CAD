import { useState } from 'react';
import { useLatest } from './useLatest';

type Handlers = Readonly<Record<string, (...args: never[]) => unknown>>;

/**
 * Gleichbleibende Rückrufe, die immer die aktuelle Fassung aufrufen: damit `memo`-Bestandteile bei unveränderten
 * Daten nicht neu rendern (M12: während einer Transaktion bleiben die Listen stehen).
 */
export function useStableHandlers<T extends Handlers>(handlers: T): T {
  const latest = useLatest(handlers);
  const [stable] = useState(
    () =>
      Object.fromEntries(
        Object.keys(handlers).map((key) => [
          key,
          (...args: never[]) => latest.current[key]?.(...args),
        ]),
      ) as unknown as T,
  );
  return stable;
}
