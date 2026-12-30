import type { SwapChangeoverOrder } from '../contracts/articleFunctions';

/**
 * Einzige Umsetzung zwischen der üblichen Wechslerschreibweise [gemeinsam, Öffner, Schließer] (11/12/14) und
 * `ContactPole` [gemeinsam, Schließer, Öffner] (ADR 0026, ADR 0085). Zweimal angewendet = Ausgangswert.
 * Nur für Wechsler aufrufen: Auch drei Anschlüsse ohne Kontaktart (U1/V1/W1) würden getauscht.
 */
export const swapChangeoverOrder: SwapChangeoverOrder = (names) => {
  const [common, second, third] = names;
  if (names.length !== 3 || common === undefined || second === undefined || third === undefined) {
    return names;
  }
  return [common, third, second];
};
