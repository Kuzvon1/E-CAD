import type { SymbolDefinition } from '@ecad/core';
import s0 from './instrument.control.room.symbol.json';
import s1 from './instrument.field.symbol.json';
import s2 from './instrument.panel.symbol.json';

// JSON-Importe haben weite Typen (z. B. direction: string). Form und Werte prüft test/library.test.ts.
export const symbols = [s0, s1, s2] as unknown as readonly SymbolDefinition[];
