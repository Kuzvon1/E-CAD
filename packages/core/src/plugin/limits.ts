/** Grenzen der Plugin-Eingaben, die `PluginLimits` und das Modell nicht schon nennen. */
export const PluginInputLimits = {
  /** Beschriftung für „Rückgängig“ (Menüzustand lässt höchstens 100 Zeichen zu). */
  labelMaxLength: 100,
  /** Meldung, Tabellenzelle, Vorgabewert eines Formularfelds. */
  textMaxLength: 2_000,
  idMaxLength: 64,
  maxChoices: 200,
  /**
   * Jedes Makro kostet mit wachsender Seite mehr: 100 Motorabgänge auf einer Seite gemessen rund 4 s, 200 rund 18 s.
   * So lange stünde die Oberfläche still.
   */
  maxMacrosPerEdit: 100,
  refPattern: /^[A-Za-z][A-Za-z0-9_-]{0,39}$/,
  formKeyPattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/,
} as const;
