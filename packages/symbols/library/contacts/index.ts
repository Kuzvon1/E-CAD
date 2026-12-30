import type { SymbolDefinition } from '@ecad/core';
import s0 from './contact.co.symbol.json';
import s1 from './contact.co.offdelay.symbol.json';
import s2 from './contact.co.ondelay.symbol.json';
import s3 from './contact.nc.symbol.json';
import s4 from './contact.nc.late.symbol.json';
import s5 from './contact.nc.offdelay.symbol.json';
import s6 from './contact.nc.ondelay.symbol.json';
import s7 from './contact.no.symbol.json';
import s8 from './contact.no.early.symbol.json';
import s9 from './contact.no.offdelay.symbol.json';
import s10 from './contact.no.ondelay.symbol.json';
import s11 from './contact.power.nc.symbol.json';
import s12 from './contact.power.no.symbol.json';
import s13 from './contact.thermal.nc.symbol.json';
import s14 from './contact.thermal.no.symbol.json';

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
