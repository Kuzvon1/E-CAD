import type { SymbolDefinition } from '@ecad/core';
import s0 from './fan.3ph.symbol.json';
import s1 from './generator.3ph.symbol.json';
import s2 from './generator.dc.symbol.json';
import s3 from './heater.1p.symbol.json';
import s4 from './heater.3p.symbol.json';
import s5 from './motor.1ph.symbol.json';
import s6 from './motor.1ph.pe.symbol.json';
import s7 from './motor.3ph.symbol.json';
import s8 from './motor.3ph.6.symbol.json';
import s9 from './motor.3ph.pe.symbol.json';
import s10 from './motor.dc.symbol.json';
import s11 from './pump.3ph.symbol.json';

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
  s9,
  s10,
  s11,
] as unknown as readonly SymbolDefinition[];
