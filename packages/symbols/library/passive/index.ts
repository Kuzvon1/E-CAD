import type { SymbolDefinition } from '@ecad/core';
import s0 from './battery.1cell.symbol.json';
import s1 from './battery.2cell.symbol.json';
import s2 from './capacitor.symbol.json';
import s3 from './capacitor.polarized.symbol.json';
import s4 from './diode.symbol.json';
import s5 from './diode.schottky.symbol.json';
import s6 from './diode.zener.symbol.json';
import s7 from './inductor.symbol.json';
import s8 from './inductor.core.symbol.json';
import s9 from './led.symbol.json';
import s10 from './potentiometer.symbol.json';
import s11 from './resistor.symbol.json';
import s12 from './resistor.ntc.symbol.json';
import s13 from './resistor.ptc.symbol.json';
import s14 from './resistor.variable.symbol.json';
import s15 from './varistor.symbol.json';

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
