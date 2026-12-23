import type {
  EntityId,
  Layer,
  Page,
  PageObject,
  ProjectProperty,
  ProjectSettings,
  StructureNode,
} from './document';
import type { DeviceModelEntityTypeMap } from './deviceModel';
import type { WireModelEntityTypeMap } from './wireModel';
import type { ArticleEntityTypeMap } from './articleModel';
import { ArticleEntityKinds } from './articleModel';
import type { TerminalCableEntityTypeMap } from './terminalCableModel';
import { TerminalCableEntityKinds } from './terminalCableModel';
import type { PlcEntityTypeMap } from './plcModel';
import { PlcEntityKinds } from './plcModel';
import type { CabinetEntityTypeMap } from './cabinetModel';
import { CabinetEntityKinds } from './cabinetModel';
import type { TitleBlockTemplate } from './titleBlock';
import type { QualityEntityTypeMap } from './qualityModel';
import { QualityEntityKinds } from './qualityModel';

/**
 * Änderungsmengen (docs/adr/0009-dokumentmodell-und-undo.md).
 *
 * Ein `ChangeSet` beschreibt eine Änderung vollständig als Vorher/Nachher je Entität. Daraus folgt:
 * - Undo = Inverse (vorher/nachher tauschen, Reihenfolge umkehren) – keine Command-spezifische Logik.
 * - Persistenz = Nachher-Zustände schreiben (`put`) bzw. löschen – ein einziger Schreibweg in db.
 * - Später: Revisionsverfolgung (M10) und JSON-Diff (M9) nutzen dieselben Daten.
 *
 * Regeln:
 * - `before === null` → Anlegen; `after === null` → Löschen; beide gesetzt → Ändern.
 *   Beide `null` ist ungültig. `id` muss zu `before`/`after` passen.
 * - Pro ChangeSet höchstens EINE Änderung je (kind, id) – `composeChangeSets` fasst zusammen.
 * - Referenzielle Integrität gilt am ENDE des ChangeSets (z. B. Seite löschen = auch ihre Objekte löschen).
 * - Mitgelieferte Layer/Vorlagen dürfen nicht gelöscht werden; Einstellungen nur geändert.
 */

export interface EntityTypeMap
  extends
    DeviceModelEntityTypeMap,
    WireModelEntityTypeMap,
    TerminalCableEntityTypeMap,
    ArticleEntityTypeMap,
    PlcEntityTypeMap,
    CabinetEntityTypeMap,
    QualityEntityTypeMap {
  settings: ProjectSettings;
  property: ProjectProperty;
  structureNode: StructureNode;
  layer: Layer;
  titleBlockTemplate: TitleBlockTemplate;
  page: Page;
  pageObject: PageObject;
}

export type EntityKind = keyof EntityTypeMap;

export const EntityKinds = [
  'settings',
  'property',
  'structureNode',
  'layer',
  'titleBlockTemplate',
  'page',
  'pageObject',
  'device',
  'projectSymbol',
  'potential',
  ...TerminalCableEntityKinds,
  ...ArticleEntityKinds,
  ...PlcEntityKinds,
  ...CabinetEntityKinds,
  ...QualityEntityKinds,
] as const satisfies readonly EntityKind[];

/** Änderung einer Entität. Für `settings` ist `id` = `ProjectSettingsId`, für `property` der Schlüssel. */
export interface EntityChangeOf<K extends EntityKind> {
  readonly kind: K;
  readonly id: EntityId;
  readonly before: EntityTypeMap[K] | null;
  readonly after: EntityTypeMap[K] | null;
}

/** Diskriminierte Vereinigung über alle Entitätsarten. */
export type EntityChange = { [K in EntityKind]: EntityChangeOf<K> }[EntityKind];

export interface ChangeSet {
  readonly changes: readonly EntityChange[];
}

export const ChangeSetLimits = {
  /** Obergrenze Änderungen pro ChangeSet (IPC und db). */
  maxChanges: 200_000,
} as const;

/**
 * Reine Hilfsfunktionen, die core MUSS bereitstellen (`packages/core/src/model/changes.ts`):
 * - `invertChangeSet(cs): ChangeSet`
 * - `composeChangeSets(a, b): ChangeSet` (a dann b; Vorher aus a, Nachher aus b; Anlegen+Löschen hebt sich auf)
 * - `applyChangeSet(doc, cs): EcadResult<DocumentState>` (prüft `before` gegen aktuellen Zustand)
 * - `validateChangeSet(cs, doc?): EcadResult<void>` (Struktur, Wertebereiche, Limits; mit `doc` auch Referenzen)
 * Die Typen dafür stehen in commands.ts.
 */
