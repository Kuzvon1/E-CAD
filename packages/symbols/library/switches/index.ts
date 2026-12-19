import type { SymbolDefinition } from '@ecad/core';
import s0 from './switch.foot.symbol.json';
import s1 from './switch.general.symbol.json';
import s2 from './switch.general.nc.symbol.json';
import s3 from './switch.key.symbol.json';
import s4 from './switch.loadbreak.3p.symbol.json';
import s5 from './switch.main.1p.symbol.json';
import s6 from './switch.main.3p.symbol.json';
import s7 from './switch.position.nc.symbol.json';
import s8 from './switch.position.no.symbol.json';
import s9 from './switch.rotary.symbol.json';
import s10 from './switch.selector.2pos.symbol.json';
import s11 from './switch.selector.3pos.symbol.json';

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
