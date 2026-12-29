import type { SymbolDefinition } from './symbol';

/**
 * Kontakte automatisch nummerieren (M13, ADR 0081). Reine Regel in `rules/contactNumbering.ts`. M14 ersetzt sie
 * für Geräte mit Artikelfunktionen durch eine andere Funktion gleicher Signatur; die Befehle ändern sich nicht.
 *
 * Aufrufer: `placeSymbol`, `assignDevice` (nur bei Gerätewechsel), Einfügen an ein vorhandenes Gerät
 * (Zwischenablage `keep`, Duplizieren `keep`, Makro mit Zielgerät), `duplicatePage`. Nie bei Kontakten, die schon
 * an diesem Gerät hängen, und nie auf nicht elektrischen Seiten.
 */
export const ContactNumberingRules = {
  /**
   * Höchste Ordnungsziffer, die von selbst vergeben wird. 9 bleibt frei, weil die Bibliothek Überlastkontakte
   * mit 95 bis 98 bezeichnet (eigene Festlegung, keine Normaussage).
   */
  maxOrdinal: 8,
  /** Höchster einpoliger Hauptkontakt: 7/8. Danach wären die Namen zweistellig wie Hilfskontakte. */
  maxMainPair: 4,
} as const;

export interface ContactNumberingRequest {
  readonly definition: SymbolDefinition;
  /** `connectionNames` der Instanz vor der Zuordnung (beim Platzieren leer). */
  readonly connectionNames: Readonly<Record<string, string>>;
  /**
   * Wirksame Anschlussnamen aller ANDEREN Darstellungen des Geräts auf elektrischen Seiten (Überschreibung, sonst
   * `defaultName`), ohne leere und ohne Anschlüsse mit Leisten- oder Kanalzuordnung. Reihenfolge ohne Bedeutung.
   */
  readonly occupiedNames: readonly string[];
}

/**
 * Warum ein Pol seinen Namen behält, obwohl er am Gerät schon vorkommt oder seine Ordnungsziffer belegt ist:
 * - `custom`: Name passt nicht zum Muster des Symbols, gilt als von Hand gesetzt.
 * - `overload`: Ordnungsziffer 9 (95 bis 98).
 * - `multiPoleMain`: Hauptkontakt mit mehreren Polen in einem Symbol.
 * - `exhausted`: keine Ordnungsziffer bzw. kein Hauptkontaktpaar mehr frei.
 */
export const ContactNamingKeptReasons = [
  'custom',
  'overload',
  'multiPoleMain',
  'exhausted',
] as const;
export type ContactNamingKeptReason = (typeof ContactNamingKeptReasons)[number];

export interface ContactNumberingResult {
  /**
   * Neue `connectionNames` der Instanz. Enthält nur Abweichungen von `defaultName` und unverändert alle Einträge, die
   * die Regel nicht anfasst.
   */
  readonly connectionNames: Readonly<Record<string, string>>;
  readonly kept: readonly {
    readonly connectionIds: readonly string[];
    readonly reason: ContactNamingKeptReason;
  }[];
}

/**
 * Regel, je Pol aus `ResolveContactPoles` in dessen Reihenfolge:
 * 1. Hilfskontakt: alle Namen zweistellig mit gemeinsamer Ordnungsziffer 1 bis 8 und den Funktionsziffern der
 *    Vorgabe. Belegt ist eine Ordnungsziffer, sobald irgendein Name in `occupiedNames` (oder ein schon behandelter
 *    Pol desselben Symbols) zweistellig ist und mit ihr beginnt.
 * 2. Ziffer frei → Name bleibt. Belegt → nächste freie Ziffer aufwärts bis 8, danach von 1 an.
 *    Die Funktionsziffern bleiben immer (auch 5 bis 8).
 * 3. Einpoliger Hauptkontakt mit Namen (2n−1)/(2n): belegt → nächstes freies Paar aufwärts bis 7/8, danach von
 *    1/2 an. Belegt ist ein Paar, sobald einer seiner Namen vorkommt.
 * 4. Sonst bleibt alles (`kept`); `device.duplicateConnectionName` meldet eine Doppelung.
 * Symbole ohne Kontaktpole, SPS-, Klemmen- und Steckersymbole: unverändert, `kept` leer.
 */
export type NumberContacts = (request: ContactNumberingRequest) => ContactNumberingResult;
