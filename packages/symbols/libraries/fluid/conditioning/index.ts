import type { SymbolDefinition } from '@ecad/core';
import s0 from './accumulator.symbol.json';
import s1 from './cooler.symbol.json';
import s2 from './filter.symbol.json';
import s3 from './lubricator.symbol.json';
import s4 from './separator.symbol.json';
import s5 from './service.unit.symbol.json';
import s6 from './silencer.symbol.json';

// JSON-Importe haben weite Typen (z. B. direction: string). Form und Werte prüft test/library.test.ts.
export const symbols = [s0, s1, s2, s3, s4, s5, s6] as unknown as readonly SymbolDefinition[];
