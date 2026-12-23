import type { SymbolDefinition } from '@ecad/core';
import s0 from './ml.actuator.blind.symbol.json';
import s1 from './ml.actuator.dimmer.symbol.json';
import s2 from './ml.actuator.switch.symbol.json';
import s3 from './ml.input.binary.symbol.json';
import s4 from './ml.supply.symbol.json';

// JSON-Importe haben weite Typen (z. B. direction: string). Form und Werte prüft test/library.test.ts.
export const symbols = [s0, s1, s2, s3, s4] as unknown as readonly SymbolDefinition[];
