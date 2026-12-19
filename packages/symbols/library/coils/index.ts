import type { SymbolDefinition } from '@ecad/core';
import s0 from './coil.contactor.symbol.json';
import s1 from './coil.general.symbol.json';
import s2 from './coil.latching.symbol.json';
import s3 from './coil.relay.symbol.json';
import s4 from './coil.solenoid.symbol.json';
import s5 from './coil.solenoid.brake.symbol.json';
import s6 from './coil.thermal.symbol.json';
import s7 from './coil.timer.offdelay.symbol.json';
import s8 from './coil.timer.ondelay.symbol.json';
import s9 from './contactor.main.2p.symbol.json';
import s10 from './contactor.main.3p.symbol.json';
import s11 from './contactor.main.4p.symbol.json';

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
