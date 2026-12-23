import type { SymbolDefinition } from '@ecad/core';
import s0 from './pressure.reducing.symbol.json';
import s1 from './pressure.relief.symbol.json';
import s2 from './pressure.sequence.symbol.json';

// JSON-Importe haben weite Typen (z. B. direction: string). Form und Werte prüft test/library.test.ts.
export const symbols = [s0, s1, s2] as unknown as readonly SymbolDefinition[];
