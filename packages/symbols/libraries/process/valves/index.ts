import type { SymbolDefinition } from '@ecad/core';
import s0 from './valve.ball.symbol.json';
import s1 from './valve.butterfly.symbol.json';
import s2 from './valve.check.symbol.json';
import s3 from './valve.control.symbol.json';
import s4 from './valve.manual.symbol.json';
import s5 from './valve.safety.symbol.json';

// JSON-Importe haben weite Typen (z. B. direction: string). Form und Werte prüft test/library.test.ts.
export const symbols = [s0, s1, s2, s3, s4, s5] as unknown as readonly SymbolDefinition[];
