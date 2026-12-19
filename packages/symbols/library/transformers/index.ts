import type { SymbolDefinition } from '@ecad/core';
import s0 from './autotransformer.symbol.json';
import s1 from './converter.freq.1ph.symbol.json';
import s2 from './converter.freq.3ph.symbol.json';
import s3 from './psu.1ph.symbol.json';
import s4 from './psu.3ph.symbol.json';
import s5 from './rectifier.symbol.json';
import s6 from './transformer.1ph.symbol.json';
import s7 from './transformer.3ph.symbol.json';
import s8 from './transformer.control.symbol.json';
import s9 from './transformer.current.symbol.json';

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
] as unknown as readonly SymbolDefinition[];
