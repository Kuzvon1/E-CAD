import type { Device, DesignationSettings } from './device';
import type { EntityId } from './document';
import type { ProjectSymbol } from './symbol';

/**
 * Erweiterung des Dokumentmodells für M2 (docs/adr/0015-betriebsmittel-und-darstellungen.md).
 *
 * WARUM GETRENNT: Die M1-Contracts (`PageObject`, `EntityTypeMap`, `DocumentState`, `DocumentSnapshot`,
 * `ProjectSettings`, `BuiltinLayerKeys`, `SnapKinds`) werden in core, db, render und desktop
 * erschöpfend verwendet (switch, Record, Ladeprüfung der mitgelieferten Layer). Würden sie jetzt
 * erweitert, bräche der Build, bevor Logik und Migration 3 existieren. Deshalb stehen die neuen Teile
 * hier und werden in Aufgabe T1a (docs/plans/M2.md) in EINEM Schritt zusammen mit Migration 3
 * eingebaut. Diese Integration ist vom architect vorab freigegeben, genau in folgendem Umfang:
 *
 * document.ts
 *   - `PageObject` um `| SymbolInstanceObject` erweitern, `PageObjectKinds` um `'symbol'`.
 *   - `BuiltinLayerKeys` um `...DeviceModelBuiltinLayerKeys` erweitern, `BuiltinIds.layers` um
 *     `DeviceModelBuiltinLayerIds` (gleiche Werte, IDs NIE ändern).
 *   - `ProjectSettings` um `readonly designation: DesignationSettings`, `DefaultProjectSettings` um
 *     `designation: DefaultDesignationSettings`.
 *   - `DocumentSnapshot` erweitert `DeviceModelSnapshotExtension`.
 * changes.ts
 *   - `EntityTypeMap` erweitert `DeviceModelEntityTypeMap`, `EntityKinds` um `'device', 'projectSymbol'`.
 * commands.ts
 *   - `DocumentState` erweitert `DeviceModelStateExtension`.
 * query.ts
 *   - `SnapKinds` um `'connection'` (Fang auf Anschlusspunkte, Vorrang vor allen anderen Arten).
 *
 * Danach gelten diese Typen unverändert weiter; die hier definierten Namen bleiben als Bausteine
 * bestehen (keine Umbenennung). Weitere Contract-Änderungen nur durch den architect.
 */

/** Zusätzliche mitgelieferte Layer ab M2 (nach Integration Teil von `BuiltinLayerKeys`). */
export const DeviceModelBuiltinLayerKeys = ['symbols', 'deviceTexts', 'connectionNames'] as const;
export type DeviceModelBuiltinLayerKey = (typeof DeviceModelBuiltinLayerKeys)[number];

/**
 * Feste IDs der neuen Layer (Migration 3 und „Neu“ legen sie an). NIE ändern.
 * - `symbols`: Standardlayer für Symbolinstanzen (Grafik).
 * - `deviceTexts`: Gerätetexte aus Textplatzhaltern (BMK, Funktionstext, Eigenschaften).
 * - `connectionNames`: Anschlussbezeichnungen.
 * Texte einer Instanz werden auf dem jeweiligen Text-Layer gezeichnet (Sichtbarkeit/Farbe von dort);
 * Auswahl und Sperre richten sich nach dem Layer der Instanz.
 */
export const DeviceModelBuiltinLayerIds = {
  symbols: '00000000-0000-4000-8000-000000000105',
  deviceTexts: '00000000-0000-4000-8000-000000000106',
  connectionNames: '00000000-0000-4000-8000-000000000107',
} as const satisfies Readonly<Record<DeviceModelBuiltinLayerKey, EntityId>>;

/** Neue Entitätsarten im ChangeSet (nach Integration Teil von `EntityTypeMap`). */
export interface DeviceModelEntityTypeMap {
  device: Device;
  projectSymbol: ProjectSymbol;
}

/** Ergänzung von `DocumentState` (Implementierung in core, inkrementell gepflegt). */
export interface DeviceModelStateExtension {
  readonly devices: ReadonlyMap<EntityId, Device>;
  readonly projectSymbols: ReadonlyMap<EntityId, ProjectSymbol>;
  /** IDs der Symbolinstanzen eines Betriebsmittels, sortiert nach Seite (Seitenbaum-Reihenfolge), dann ID. */
  getDeviceObjectIds(deviceId: EntityId): readonly EntityId[];
  /** IDs der Instanzen eines Projektsymbols (für „unbenutzt löschen“ und Aktualisieren). */
  getSymbolUsage(projectSymbolId: EntityId): readonly EntityId[];
  /** Projektsymbol über Herkunft (eindeutig je libraryId + key). */
  findProjectSymbol(libraryId: string, key: string): ProjectSymbol | undefined;
}

/** Ergänzung von `DocumentSnapshot` (Arrays nach ID sortiert). */
export interface DeviceModelSnapshotExtension {
  readonly devices: readonly Device[];
  readonly projectSymbols: readonly ProjectSymbol[];
}

/** Hilfstyp für Tests/Implementierung bis zur Integration. */
export interface DeviceModelSettingsExtension {
  readonly designation: DesignationSettings;
}
