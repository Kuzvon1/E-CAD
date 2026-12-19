import type { SymbolDefinition } from '@ecad/core';
import s0 from './breaker.1p.symbol.json';
import s1 from './breaker.2p.symbol.json';
import s2 from './breaker.3p.symbol.json';
import s3 from './breaker.4p.symbol.json';
import s4 from './fuse.1p.symbol.json';
import s5 from './fuse.3p.symbol.json';
import s6 from './fuse.disconnector.1p.symbol.json';
import s7 from './fuse.disconnector.3p.symbol.json';
import s8 from './motor.protector.3p.symbol.json';
import s9 from './overload.3p.symbol.json';
import s10 from './rcbo.2p.symbol.json';
import s11 from './rcbo.4p.symbol.json';
import s12 from './rcd.2p.symbol.json';
import s13 from './rcd.4p.symbol.json';
import s14 from './surge.1p.symbol.json';
import s15 from './surge.3p.symbol.json';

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
  s15,
] as unknown as readonly SymbolDefinition[];
