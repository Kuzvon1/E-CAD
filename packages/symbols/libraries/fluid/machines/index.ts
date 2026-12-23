import type { SymbolDefinition } from '@ecad/core';
import s0 from './compressor.symbol.json';
import s1 from './motor.hydraulic.symbol.json';
import s2 from './motor.pneumatic.symbol.json';
import s3 from './pump.fixed.symbol.json';
import s4 from './pump.variable.symbol.json';

// JSON-Importe haben weite Typen (z. B. direction: string). Form und Werte prüft test/library.test.ts.
export const symbols = [s0, s1, s2, s3, s4] as unknown as readonly SymbolDefinition[];
