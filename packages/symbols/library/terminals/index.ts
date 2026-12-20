import type { SymbolDefinition } from '@ecad/core';
import s0 from './plug.3p.symbol.json';
import s1 from './plug.4p.symbol.json';
import s2 from './plug.pin.symbol.json';
import s3 from './socket.3p.symbol.json';
import s4 from './socket.4p.symbol.json';
import s5 from './socket.pin.symbol.json';
import s6 from './terminal.symbol.json';
import s7 from './terminal.disconnect.symbol.json';
import s8 from './terminal.double.symbol.json';
import s9 from './terminal.fuse.symbol.json';
import s10 from './terminal.n.symbol.json';
import s11 from './terminal.pe.symbol.json';
import s12 from './terminal.triple.symbol.json';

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
] as unknown as readonly SymbolDefinition[];
