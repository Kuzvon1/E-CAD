import type { SymbolDefinition } from '@ecad/core';
import s0 from './buzzer.symbol.json';
import s1 from './counter.energy.symbol.json';
import s2 from './counter.hours.symbol.json';
import s3 from './counter.pulse.symbol.json';
import s4 from './horn.symbol.json';
import s5 from './lamp.symbol.json';
import s6 from './lamp.blue.symbol.json';
import s7 from './lamp.green.symbol.json';
import s8 from './lamp.red.symbol.json';
import s9 from './lamp.white.symbol.json';
import s10 from './lamp.yellow.symbol.json';
import s11 from './meter.a.symbol.json';
import s12 from './meter.general.symbol.json';
import s13 from './meter.hz.symbol.json';
import s14 from './meter.temp.symbol.json';
import s15 from './meter.v.symbol.json';
import s16 from './meter.w.symbol.json';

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
  s16,
] as unknown as readonly SymbolDefinition[];
