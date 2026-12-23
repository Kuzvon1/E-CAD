import type { SymbolDefinition } from '@ecad/core';
import s0 from './actuator.blind.symbol.json';
import s1 from './actuator.dimmer.symbol.json';
import s2 from './actuator.heating.symbol.json';
import s3 from './actuator.switch.symbol.json';
import s4 from './coupler.area.symbol.json';
import s5 from './coupler.line.symbol.json';
import s6 from './gateway.symbol.json';
import s7 from './input.binary.symbol.json';
import s8 from './push.1.symbol.json';
import s9 from './push.2.symbol.json';
import s10 from './push.4.symbol.json';
import s11 from './sensor.brightness.symbol.json';
import s12 from './sensor.motion.symbol.json';
import s13 from './sensor.temperature.symbol.json';
import s14 from './supply.symbol.json';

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
