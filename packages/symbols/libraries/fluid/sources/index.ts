import type { SymbolDefinition } from '@ecad/core';
import s0 from './exhaust.symbol.json';
import s1 from './supply.hydraulic.symbol.json';
import s2 from './supply.pneumatic.symbol.json';
import s3 from './tank.symbol.json';

// JSON-Importe haben weite Typen (z. B. direction: string). Form und Werte prüft test/library.test.ts.
export const symbols = [s0, s1, s2, s3] as unknown as readonly SymbolDefinition[];
