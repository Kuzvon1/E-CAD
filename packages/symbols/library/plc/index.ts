import type { SymbolDefinition } from '@ecad/core';
import s0 from './plc.ai.i.symbol.json';
import s1 from './plc.ai.rtd.symbol.json';
import s2 from './plc.ai.u.symbol.json';
import s3 from './plc.ao.i.symbol.json';
import s4 from './plc.ao.u.symbol.json';
import s5 from './plc.counter.symbol.json';
import s6 from './plc.di.symbol.json';
import s7 from './plc.di.4.symbol.json';
import s8 from './plc.di.8.symbol.json';
import s9 from './plc.do.symbol.json';
import s10 from './plc.do.4.symbol.json';
import s11 from './plc.do.8.symbol.json';
import s12 from './plc.relay.symbol.json';
import s13 from './plc.relay.co.symbol.json';
import s14 from './plc.supply.symbol.json';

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
  s12,
  s13,
  s14,
] as unknown as readonly SymbolDefinition[];
