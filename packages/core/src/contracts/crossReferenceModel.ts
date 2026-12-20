import type { CrossReferenceSettings } from './crossReference';
import type { EntityId } from './document';

/**
 * Erweiterung des Dokumentmodells für M4 (docs/adr/0026-querverweise-berechnung-und-darstellung.md).
 *
 * WARUM GETRENNT (wie deviceModel.ts/wireModel.ts): `ProjectSettings`, `BuiltinLayerKeys`,
 * `BuiltinIds.layers` und `RuleCodes` werden in core, db, render und desktop erschöpfend verwendet
 * (Record, Ladeprüfung, i18n-Paritätstest, `RuleDefinitionTable`). Würden sie jetzt erweitert, bräche
 * der Build, bevor Logik und Migration 5 existieren. Die Integration ist vom architect vorab freigegeben,
 * genau in folgendem Umfang:
 *
 * Aufgabe T1 (core-engine, docs/plans/M4.md), in EINEM Schritt mit Migration 5:
 *   document.ts
 *     - `BuiltinLayerKeys` um `...CrossReferenceModelBuiltinLayerKeys` (hinter `...WireModelBuiltinLayerKeys`),
 *       `BuiltinIds.layers` um `...CrossReferenceModelBuiltinLayerIds` (IDs NIE ändern).
 *     - `ProjectSettings` um `readonly crossReferences: CrossReferenceSettings`,
 *       `DefaultProjectSettings` um `crossReferences: DefaultCrossReferenceSettings`.
 *   apps/desktop (nur Pflicht-Ergänzungen für den i18n-Paritätstest): de/en-Schlüssel des neuen Layers
 *     (Gruppe layers.builtin); Platzhalterfälle, die der Compiler verlangt, mit Kommentar `// M4: T6`.
 *
 * Aufgabe T5 (standards-expert), in EINEM Schritt mit der Regel und ihrem `RuleDefinitions`-Eintrag:
 *   ruleCheck.ts
 *     - `RuleCodes` um `...CrossReferenceRuleCodes` (am Ende anhängen).
 *
 * Danach gelten diese Typen unverändert weiter; die hier definierten Namen bleiben als Bausteine
 * bestehen (keine Umbenennung). Weitere Contract-Änderungen nur durch den architect.
 */

/** Zusätzlicher mitgelieferter Layer ab M4 (nach Integration Teil von `BuiltinLayerKeys`). */
export const CrossReferenceModelBuiltinLayerKeys = ['crossReferences'] as const;
export type CrossReferenceModelBuiltinLayerKey =
  (typeof CrossReferenceModelBuiltinLayerKeys)[number];

/**
 * Feste ID des neuen Layers (Migration 5 und „Neu“ legen ihn an). NIE ändern.
 * - `crossReferences`: Querverweistexte an Symbolen und Verbindern sowie der Kontaktspiegel. Sichtbarkeit,
 *   Farbe und `printable` von dort; Auswahl/Sperre richtet sich nach dem Layer des Quellobjekts.
 *   Vorschlag für das eingefrorene Literal: Farbe dunkelgrau wie `connectionNames`, Linienbreite 0,18 mm,
 *   `sortOrder` hinter `connectors`.
 */
export const CrossReferenceModelBuiltinLayerIds = {
  crossReferences: '00000000-0000-4000-8000-000000000111',
} as const satisfies Readonly<Record<CrossReferenceModelBuiltinLayerKey, EntityId>>;

/**
 * Neue Regelcodes (nach Integration Teil von `RuleCodes`, Kategorie `device`):
 * - `device.secondaryWithoutMain` (info): Betriebsmittel hat Nebendarstellungen mit Kontaktart, aber keine
 *   Hauptdarstellung – Kontakte zeigen keinen Querverweis. Ziele: alle Nebendarstellungen.
 */
export const CrossReferenceRuleCodes = ['device.secondaryWithoutMain'] as const;
export type CrossReferenceRuleCode = (typeof CrossReferenceRuleCodes)[number];

/** Hilfstyp für Tests/Implementierung bis zur Integration. */
export interface CrossReferenceSettingsExtension {
  readonly crossReferences: CrossReferenceSettings;
}
