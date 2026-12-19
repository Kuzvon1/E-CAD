import type { SymbolDefinition } from '@ecad/core';
import s0 from './push.co.symbol.json';
import s1 from './push.double.symbol.json';
import s2 from './push.estop.symbol.json';
import s3 from './push.lit.nc.symbol.json';
import s4 from './push.lit.no.symbol.json';
import s5 from './push.mushroom.nc.symbol.json';
import s6 from './push.mushroom.no.symbol.json';
import s7 from './push.nc.symbol.json';
import s8 from './push.no.symbol.json';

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
