import type { SymbolDefinition } from '@ecad/core';
import s0 from './check.symbol.json';
import s1 from './check.pilot.symbol.json';
import s2 from './check.spring.symbol.json';
import s3 from './flow.throttle.symbol.json';
import s4 from './flow.throttle.check.symbol.json';
import s5 from './logic.dual.symbol.json';
import s6 from './logic.quick.exhaust.symbol.json';
import s7 from './logic.shuttle.symbol.json';
import s8 from './shutoff.symbol.json';

// JSON-Importe haben weite Typen (z. B. direction: string). Form und Werte prüft test/library.test.ts.
export const symbols = [
  s0,
  s1,
  s2,
  s3,
  s4,
  s5,
  s6,
  s7,
  s8,
] as unknown as readonly SymbolDefinition[];
