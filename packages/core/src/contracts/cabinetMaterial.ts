import type { Command, DocumentState } from './commands';
import type { EntityId } from './document';
import type { Coord } from './geometry';
import type { Quantity } from './articles';

/**
 * Hutschienen und Kabelkanäle in der Stückliste (ADR 0078), ohne neues Dateiformat: Welcher Projektartikel für ein
 * Profil gilt, steht in seinem freien Merkmal `CabinetMaterialPropertyKey` (`Article.properties`).
 */
export const CabinetMaterialPropertyKey = 'ecad.cabinetMaterial';

/** Alle Schienen gleicher Profilbreite bzw. alle Kanäle gleicher Breite und Tiefe. */
export type CabinetMaterialProfile =
  | { readonly kind: 'rail'; readonly profileWidth: Coord }
  | { readonly kind: 'duct'; readonly faceWidth: Coord; readonly depth: Coord };

/** Wert des Merkmals: `rail:3500` bzw. `duct:4000x6000` (1/100 mm, ohne führende Nullen). */
export type FormatCabinetMaterialProfile = (profile: CabinetMaterialProfile) => string;
/** `null` bei jedem anderen Text; ein ungültiges Merkmal gilt als nicht gesetzt. */
export type ParseCabinetMaterialProfile = (value: string) => CabinetMaterialProfile | null;

/** Bedarf eines Profils in einem Schrank. */
export interface CabinetMaterialUsage {
  readonly cabinetId: EntityId;
  /** Ort des Schranks: bestimmt die Gruppe der Stückliste. */
  readonly locationNodeId: EntityId | null;
  readonly profile: CabinetMaterialProfile;
  /** Zahl der Schienen bzw. Kanäle. */
  readonly pieces: number;
  /** Summe der gezeichneten Längen, ohne Verschnitt. */
  readonly totalLength: Coord;
  /**
   * Zugeordneter Projektartikel oder `null`. Tragen mehrere dasselbe Merkmal, gilt der mit der kleinsten ID; die
   * Regel meldet den Fall.
   */
  readonly articleId: EntityId | null;
  /**
   * Menge in 1/1000 der Einheit des Artikels, 0 ohne Artikel. `meter`: Gesamtlänge. Jede andere Einheit: Stückzahl,
   * also je Schiene oder Kanal ein Stück.
   */
  readonly quantity: Quantity;
}

/** core, rein; sortiert nach Schrankname, dann `rail` vor `duct`, dann Maßen. */
export type ComputeCabinetMaterial = (state: DocumentState) => readonly CabinetMaterialUsage[];

/**
 * Setzt oder löst (`articleId: null`) die Zuordnung eines Profils, ein Undo-Schritt. Entfernt dasselbe Merkmal an
 * anderen Projektartikeln.
 */
export type AssignCabinetMaterial = (input: {
  readonly profile: CabinetMaterialProfile;
  readonly articleId: EntityId | null;
}) => Command;

/**
 * Regeln (Integration in `RuleCodes`, am Ende):
 * - `article.cabinetMaterialWithoutArticle` (info): Profil im Schrank ohne Artikel; steht nicht in der Stückliste.
 * - `article.cabinetMaterialAmbiguous` (warning): mehrere Projektartikel mit demselben Merkmal.
 */
export const CabinetMaterialRuleCodes = [
  'article.cabinetMaterialWithoutArticle',
  'article.cabinetMaterialAmbiguous',
] as const;
export type CabinetMaterialRuleCode = (typeof CabinetMaterialRuleCodes)[number];
