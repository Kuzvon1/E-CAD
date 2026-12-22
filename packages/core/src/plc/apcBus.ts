import { PlcApcBusTypes } from '../contracts/plcApc';

const matchers = PlcApcBusTypes.map((bus) => ({
  type: bus.type,
  // Ganzes Wort: davor und danach weder Buchstabe noch Ziffer.
  pattern: new RegExp(`(?<![\\p{L}\\p{N}])(?:${bus.keywords.join('|')})(?![\\p{L}\\p{N}])`, 'iu'),
}));

/** Netzart zum freien Protokolltext (`PlcApcBusTypes`), `null` = nicht zuordenbar. */
export function plcApcBusType(protocol: string): string | null {
  return matchers.find((m) => m.pattern.test(protocol))?.type ?? null;
}
