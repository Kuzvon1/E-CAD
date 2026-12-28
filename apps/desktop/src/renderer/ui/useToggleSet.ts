import { useState } from 'react';

/** Menge auf- bzw. zugeklappter Knoten mit Umschalten. */
export function useToggleSet(): readonly [ReadonlySet<string>, (id: string) => void] {
  const [set, setSet] = useState<ReadonlySet<string>>(new Set());
  const [toggle] = useState(() => (id: string): void => {
    setSet((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  });
  return [set, toggle];
}
