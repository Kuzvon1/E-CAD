import type { EntityId } from './document';
import type { PotentialDefinition, WireSettings } from './wiring';

/**
 * Erweiterung des Dokumentmodells für M3 (docs/adr/0018-leitungsmodell.md).
 *
 * WARUM GETRENNT (wie deviceModel.ts in M2): `PageObject`, `PageObjectKinds`, `EntityTypeMap`,
 * `EntityKinds`, `DocumentState`, `DocumentSnapshot`, `ProjectSettings`, `BuiltinLayerKeys` und
 * `SnapKinds` werden in core, db, render und desktop erschöpfend verwendet (switch, Record, Ladeprüfung,
 * i18n-Paritätstest). Würden sie jetzt erweitert, bräche der Build, bevor Logik und Migration 4
 * existieren. Die neuen Teile stehen deshalb hier und in wiring.ts und werden in Aufgabe T1a
 * (docs/plans/M3.md) in EINEM Schritt zusammen mit Migration 4 eingebaut. Diese Integration ist vom
 * architect vorab freigegeben, genau in folgendem Umfang:
 *
 * document.ts
 *   - `PageObject` um `| WireObject | JunctionObject | PotentialConnectorObject | ContinuationObject`,
 *     `PageObjectKinds` um `...WiringPageObjectKinds` (Reihenfolge: hinter `'symbol'`).
 *   - `BuiltinLayerKeys` um `...WireModelBuiltinLayerKeys`, `BuiltinIds.layers` um
 *     `WireModelBuiltinLayerIds` (IDs NIE ändern).
 *   - `ProjectSettings` um `readonly wires: WireSettings`, `DefaultProjectSettings` um
 *     `wires: DefaultWireSettings`.
 *   - `DocumentSnapshot` erweitert `WireModelSnapshotExtension`.
 * changes.ts
 *   - `EntityTypeMap` erweitert `WireModelEntityTypeMap`, `EntityKinds` um `'potential'`.
 * commands.ts
 *   - `DocumentState` erweitert `WireModelStateExtension`.
 * query.ts
 *   - `SnapKinds` um `...WireModelSnapKinds` (Priorität siehe dort).
 * symbol.ts
 *   - nichts: `SymbolDefinition` hat die optionalen Felder aus `SymbolConnectivityFields` bereits
 *     (architect, M3-Planung); T1a ergänzt nur den Validator.
 * apps/desktop (nur Pflicht-Ergänzungen, damit der i18n-Paritätstest grün bleibt)
 *   - de/en-Schlüssel für die neuen Layer (Gruppe layers.builtin) und die neuen Objektarten
 *     (Gruppe inspector.title); Platzhalterfälle `case 'wire' | 'junction' | …`, die der Compiler
 *     verlangt, mit Kommentar `// M3: T7/T8`.
 *
 * Danach gelten diese Typen unverändert weiter; die hier definierten Namen bleiben als Bausteine
 * bestehen (keine Umbenennung). Weitere Contract-Änderungen nur durch den architect.
 */

/** Zusätzliche mitgelieferte Layer ab M3 (nach Integration Teil von `BuiltinLayerKeys`). */
export const WireModelBuiltinLayerKeys = ['wires', 'wireLabels', 'connectors'] as const;
export type WireModelBuiltinLayerKey = (typeof WireModelBuiltinLayerKeys)[number];

/**
 * Feste IDs der neuen Layer (Migration 4 und „Neu“ legen sie an). NIE ändern.
 * - `wires`: Standardlayer für Leitungen und Knoten.
 * - `wireLabels`: Leitungsbeschriftung (Nummer, später Querschnitt/Farbe); Texte einer Leitung werden
 *   dort gezeichnet (Sichtbarkeit/Farbe von dort), Auswahl/Sperre richtet sich nach dem Layer der Leitung.
 * - `connectors`: Standardlayer für Potenzialverbinder und Unterbrechungsstellen.
 */
export const WireModelBuiltinLayerIds = {
  wires: '00000000-0000-4000-8000-000000000108',
  wireLabels: '00000000-0000-4000-8000-000000000109',
  connectors: '00000000-0000-4000-8000-000000000110',
} as const satisfies Readonly<Record<WireModelBuiltinLayerKey, EntityId>>;

/**
 * Neue Fangarten. Priorität bei gleichem Abstand: `connection` > `junction` > `wire` > übrige M1-Arten.
 * - `junction`: Knotenposition und Anschlusspunkte von Verbindern.
 * - `wire`: nächster Punkt auf einem Leitungssegment, auf das Raster des Segments gerundet
 *   (`SnapResult.sourceId` = Leitung). Grundlage für „Abzweig auf Leitung“.
 */
export const WireModelSnapKinds = ['junction', 'wire'] as const;
export type WireModelSnapKind = (typeof WireModelSnapKinds)[number];

/** Neue Entitätsart im ChangeSet (nach Integration Teil von `EntityTypeMap`). */
export interface WireModelEntityTypeMap {
  potential: PotentialDefinition;
}

/** Ergänzung von `DocumentState` (Implementierung in core, inkrementell gepflegt). */
export interface WireModelStateExtension {
  readonly potentials: ReadonlyMap<EntityId, PotentialDefinition>;
  /**
   * IDs der Leitungen, deren `from` oder `to` auf das Objekt zeigt (Symbolinstanz, Knoten, Verbinder),
   * nach ID sortiert. Grundlage für Gummiband/Neu-Routen und Löschregeln.
   */
  getAttachedWireIds(objectId: EntityId): readonly EntityId[];
  /** Potenzialverbinder einer Potenzialdefinition, sortiert nach Seite (Seitenbaum), dann ID. */
  getPotentialConnectorIds(potentialId: EntityId): readonly EntityId[];
  /** Unterbrechungsstellen mit dieser Bezeichnung, sortiert nach Seite (Seitenbaum), dann ID. */
  getContinuationIds(name: string): readonly EntityId[];
  findPotentialByName(name: string): PotentialDefinition | undefined;
}

/** Ergänzung von `DocumentSnapshot` (nach ID sortiert). */
export interface WireModelSnapshotExtension {
  readonly potentials: readonly PotentialDefinition[];
}

/** Hilfstyp für Tests/Implementierung bis zur Integration. */
export interface WireModelSettingsExtension {
  readonly wires: WireSettings;
}
