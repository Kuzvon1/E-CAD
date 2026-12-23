import type { SymbolDefinition } from '@ecad/core';
import s0 from './gauge.flow.symbol.json';
import s1 from './gauge.pressure.symbol.json';
import s2 from './switch.pressure.symbol.json';

// JSON-Importe haben weite Typen (z. B. direction: string). Form und Werte prüft test/library.test.ts.
export const symbols = [s0, s1, s2] as unknown as readonly SymbolDefinition[];
