import type { SymbolDefinition } from '@ecad/core';
import s0 from './blackbox.2pin.symbol.json';
import s1 from './blackbox.4pin.symbol.json';
import s2 from './earth.chassis.symbol.json';
import s3 from './earth.functional.symbol.json';
import s4 from './earth.ground.symbol.json';
import s5 from './earth.protective.symbol.json';
import s6 from './junction.branch.symbol.json';
import s7 from './junction.dot.symbol.json';
import s8 from './shield.cable.symbol.json';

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
