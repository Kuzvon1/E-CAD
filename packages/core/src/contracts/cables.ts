import type { Command, DocumentState } from './commands';
import type { EntityId, PageObjectBase } from './document';
import type { ResolvedSymbolText } from './editing';
import type { Box, Point } from './geometry';
import type { TextMetricsProvider } from './query';
import type { SymbolGraphic } from './symbol';
import type { NewOwnerDeviceInput } from './terminals';
import type { CrossSection, WireColor, WireLabelPlacement } from './wiring';

/**
 * Kabel, Adern, Kabeltypen und Kabeldefinitionslinie (M5). Entscheidung: docs/adr/0029-kabelmodell.md,
 * Persistenz: docs/adr/0031-persistenz-migration-6.md.
 *
 * Grundsätze:
 * - Ein **Kabel** ist ein Betriebsmittel (`Device`, z. B. `-W1`) mit Zusatzdaten (`Cable`, 1:1).
 * - **Adern** (`CableCore`) sind eigene Entitäten des Kabels mit Reihenfolge, Bezeichnung (Nummer oder
 *   Farbe), Farbe (IEC 60757), Querschnitt und Rolle (Leiter, Schutzleiter, Schirm).
 * - **Zuordnung**: Eine Leitung trägt optional die Ader, über die sie geführt wird (`WireObject.cableCoreId`,
 *   nach Integration). Mehrere Leitungen derselben Verbindung (über Knoten) dürfen dieselbe Ader tragen.
 *   Kabelplan, Ziele und Belegung werden daraus BERECHNET (connections.ts, reports.ts).
 * - **Kabeltypen** sind Projektdaten (`CableType`, herstellerneutral, eigene Angaben); Artikel folgen in M6.
 * - **Kabeldefinitionslinie** (`CableDefinitionObject`, Seitenobjekt) ist eine Darstellung des Kabels im
 *   Schaltplan. Sie verbindet nichts: Beim Zeichnen ermittelt der Befehl EINMAL die gekreuzten Leitungen und
 *   ordnet ihnen Adern zu (gespeichert an den Leitungen). Spätere Geometrieänderungen ändern die Zuordnung
 *   nicht (Grundsatz ADR 0018: keine Verbindung aus zufälliger Geometrie).
 */

// ---------------------------------------------------------------------------
// Adern
// ---------------------------------------------------------------------------

/**
 * Rolle einer Ader: `conductor` (aktiver Leiter/Signal), `protectiveEarth` (Schutzleiter, üblich GNYE),
 * `shield` (Schirm/Geflecht, ohne Querschnittsangabe möglich). Nur ergänzen, nie umbenennen.
 */
export const CableCoreRoles = ['conductor', 'protectiveEarth', 'shield'] as const;
export type CableCoreRole = (typeof CableCoreRoles)[number];

/** Ader eines Kabels (Entität `cableCore`). */
export interface CableCore {
  readonly id: EntityId;
  readonly cableId: EntityId;
  /** Reihenfolge im Kabel (aufsteigend, Gleichstand nach `id`), Ganzzahl, Lücken erlaubt. */
  readonly sortIndex: number;
  /**
   * Aderbezeichnung, wie sie auf der Ader steht: Nummer (`1`, `2`), Farbkürzel (`BN`, `GNYE`) oder frei
   * (`SH`); eindeutig je Kabel. Muster `CableLimits.coreDesignationPattern`.
   */
  readonly designation: string;
  /** Aderfarbe (IEC-60757-Kürzel wie Leitungen) oder `null` (z. B. nummerierte schwarze Adern: `BK`). */
  readonly color: WireColor | null;
  readonly crossSection: CrossSection | null;
  readonly role: CableCoreRole;
}

/** Ader in einer Kabeltyp-Vorlage (ohne IDs). */
export interface CableTypeCore {
  readonly designation: string;
  readonly color: WireColor | null;
  readonly crossSection: CrossSection | null;
  readonly role: CableCoreRole;
}

// ---------------------------------------------------------------------------
// Kabeltypen (Projektdaten, Entität `cableType`)
// ---------------------------------------------------------------------------

/**
 * Kabeltyp (herstellerneutral). Eindeutig über `name`. Vorlagen aus rules/ (`CableTypePresets`,
 * standards-expert): übliche Aufbauten wie `3G1,5`, `4G1,5`, `5G2,5`, `7G1,5`, `4x0,75 geschirmt`,
 * `3x0,34 (BN/BU/BK)`. „Neu“ legt keine Typen an.
 */
export interface CableType {
  readonly id: EntityId;
  /** z. B. `Steuerleitung 7G1,5`. Muster `CableLimits.typeNamePattern`. */
  readonly name: string;
  readonly description: string;
  /** Aufbau in Reihenfolge; 1..`CableLimits.maxCores`. */
  readonly cores: readonly CableTypeCore[];
  /** Außendurchmesser in 1/100 mm oder `null`. Der Kanalfüllgrad in M8 zählt noch keine Kabel (ADR 0049). */
  readonly outerDiameter: number | null;
  /** Freitext, z. B. `300/500 V`. */
  readonly voltageRating: string;
}

export type CableTypePreset = Omit<CableType, 'id'>;

// ---------------------------------------------------------------------------
// Kabel (Entität `cable`)
// ---------------------------------------------------------------------------

/** Zusatzdaten eines Betriebsmittels, das ein Kabel ist (genau eines je Device). */
export interface Cable {
  readonly id: EntityId;
  /** `Device.id`, eindeutig; ein Device ist nie zugleich Leiste und Kabel. */
  readonly deviceId: EntityId;
  /**
   * Typ, aus dem die Adern angelegt wurden, oder `null`. Die Adern sind danach eigenständig (Änderungen
   * am Typ wirken nicht rückwirkend; der Befehl `applyCableType` übernimmt ausdrücklich).
   */
  readonly cableTypeId: EntityId | null;
  /** Länge in ganzen Millimetern oder `null` (Anzeige in m). */
  readonly length: number | null;
}

// ---------------------------------------------------------------------------
// Kabeldefinitionslinie (Seitenobjekt `cableDefinition`)
// ---------------------------------------------------------------------------

/**
 * Darstellung eines Kabels im Schaltplan: gerade Linie von `start` nach `end` (üblich schräg oder
 * senkrecht über die Adern gezeichnet) mit Beschriftung (Kennzeichen, Typ, Aufbau). Gespeichert in
 * `page_object` mit `device_id` = Kabel-Device (vorhandene Spalte, Migration 3).
 * Standardlayer: mitgelieferter Layer `cables` (Migration 6).
 */
export interface CableDefinitionObject extends PageObjectBase {
  readonly kind: 'cableDefinition';
  /** Device des Kabels (muss ein `Cable` haben). */
  readonly deviceId: EntityId;
  readonly start: Point;
  readonly end: Point;
  /** Lage/Sichtbarkeit der Beschriftung, `null` = Standardlage (am `end`, neben der Linie). */
  readonly label: WireLabelPlacement | null;
}

/** core `layoutCableDefinition`: Grafik in Seitenkoordinaten (feste eigene Gestaltung in core). */
export interface CableDefinitionLayout {
  readonly graphics: readonly SymbolGraphic[];
  /** Zeilen der Beschriftung: Kennzeichen (Modus `differing` zur Seite), Typname, Aufbau (`4G1,5`). */
  readonly texts: readonly ResolvedSymbolText[];
  readonly bounds: Box;
}

export type LayoutCableDefinition = (
  state: DocumentState,
  object: CableDefinitionObject,
  metrics: TextMetricsProvider,
) => CableDefinitionLayout;

// ---------------------------------------------------------------------------
// Grenzen
// ---------------------------------------------------------------------------

export const CableLimits = {
  maxCores: 200,
  coreDesignationPattern: '^\\S(?:.{0,14}\\S)?$',
  coreDesignationMaxLength: 16,
  typeNamePattern: '^\\S(?:.{0,62}\\S)?$',
  typeNameMaxLength: 64,
  descriptionMaxLength: 200,
  voltageRatingMaxLength: 64,
  /** 10 km. */
  maxLength: 10_000_000,
  /** 200 mm. */
  maxOuterDiameter: 20_000,
  maxCables: 20_000,
  maxCableTypes: 1_000,
  maxSortIndex: 1_000_000_000,
} as const;

// ---------------------------------------------------------------------------
// rules/ (standards-expert)
// ---------------------------------------------------------------------------

/**
 * Kurzaufbau eines Kabels für Beschriftung und Berichte (rules/), z. B. `4G1,5` (mit Schutzleiter GNYE),
 * `4x0,75` (ohne), `3x0,34+SH` (mit Schirm), gemischte Querschnitte `3x2,5+1x1,5`. Dezimaltrennzeichen
 * aus `decimalSeparator`. Leeres Kabel → ''.
 */
export type FormatCableCoreSummary = (
  cores: readonly Pick<CableCore, 'crossSection' | 'role'>[],
  decimalSeparator: ',' | '.',
) => string;

/**
 * Zuordnungsstrategie für `assignCores`:
 * - `byOrder`: freie Adern (ohne Zuordnung, Rolle `conductor`) in Kabelreihenfolge auf die Leitungen in
 *   der gegebenen Reihenfolge; Leitungen im Schutzleiternetz (Potenzialtyp PE/PEN) bekommen bevorzugt eine
 *   freie Ader mit Rolle `protectiveEarth`.
 * - `byColor`: Leitung mit gesetzter Farbe → freie Ader gleicher Farbe, sonst wie `byOrder`.
 * Ausgewählt von rules/ `PlanCoreAssignment` (rein), ausgeführt vom Befehl.
 */
export const CoreAssignmentStrategies = ['byOrder', 'byColor'] as const;
export type CoreAssignmentStrategy = (typeof CoreAssignmentStrategies)[number];

export interface CoreAssignmentWire {
  readonly wireId: EntityId;
  readonly color: WireColor | null;
  /** Leitung liegt in einem Netz mit Potenzialtyp PE/PEN (direkt oder weitergegeben). */
  readonly protectiveEarth: boolean;
}

/** rules/: Plan Leitung → Ader (`null` = keine freie Ader mehr). Rein, deterministisch. */
export type PlanCoreAssignment = (
  wires: readonly CoreAssignmentWire[],
  freeCores: readonly CableCore[],
  strategy: CoreAssignmentStrategy,
) => readonly { readonly wireId: EntityId; readonly coreId: EntityId | null }[];

// ---------------------------------------------------------------------------
// Commands (core, Aufgabe T5)
// ---------------------------------------------------------------------------

export type CableCorePatch = Partial<
  Pick<CableCore, 'designation' | 'color' | 'crossSection' | 'role'>
>;

/**
 * Befehlsfabriken für Kabel (core `packages/core/src/commands/cables.ts`, Aufgabe T5). Je Befehl ein
 * ChangeSet. Fehler → `INVALID_DOCUMENT_CHANGE` mit `params.reason` (i18n `commandErrors.cables.<reason>`).
 */
export interface CableCommandFactories {
  /** Legt Device (Auto-BMK `CableLetterCodes`) + Kabel an; Adern aus dem Typ, falls angegeben. */
  createCable(input: {
    readonly device: NewOwnerDeviceInput | { readonly existingDeviceId: EntityId };
    readonly cableTypeId: EntityId | null;
    readonly length?: number | null | undefined;
  }): Command;
  /** Löscht Kabel, Adern, Kabeldefinitionslinien und Aderzuordnungen der Leitungen (`keepDevice` wie bei Leisten). */
  deleteCable(cableId: EntityId, options: { readonly keepDevice: boolean }): Command;
  updateCable(cableId: EntityId, patch: { readonly length?: number | null | undefined }): Command;
  /**
   * Übernimmt den Aufbau eines Typs: Ader i des Typs ersetzt die Daten von Ader i (Zuordnungen bleiben),
   * zusätzliche Adern werden angelegt, überzählige ohne Zuordnung gelöscht; überzählige MIT Zuordnung →
   * Fehler `coresInUse`.
   */
  applyCableType(cableId: EntityId, cableTypeId: EntityId): Command;
  addCores(
    cableId: EntityId,
    cores: readonly CableTypeCore[],
    beforeCoreId: EntityId | null,
  ): Command;
  updateCore(coreId: EntityId, patch: CableCorePatch): Command;
  moveCores(
    cableId: EntityId,
    coreIds: readonly EntityId[],
    beforeCoreId: EntityId | null,
  ): Command;
  /** Löscht Adern; Leitungen verlieren die Zuordnung. */
  deleteCores(coreIds: readonly EntityId[]): Command;
  /** Ordnet Leitungen (Reihenfolge = Zuordnungsreihenfolge) Adern zu, `PlanCoreAssignment`. */
  assignCores(
    wireIds: readonly EntityId[],
    cableId: EntityId,
    strategy: CoreAssignmentStrategy,
  ): Command;
  /** Gezielt: eine Leitung einer bestimmten Ader zuordnen bzw. lösen (`coreId = null`). */
  setWireCore(wireId: EntityId, coreId: EntityId | null): Command;
  /**
   * Kabeldefinitionslinie zeichnen. `assignCrossedWires`: Leitungen der Seite, deren Segmente die Strecke
   * start–end schneiden (core-Geometrie, einmalig), in Schnittreihenfolge ab `start` per `strategy`
   * zuordnen. Neues Kabel über `cable.type = 'new'`.
   */
  placeCableDefinition(input: {
    readonly pageId: EntityId;
    readonly start: Point;
    readonly end: Point;
    readonly cable:
      | { readonly type: 'existing'; readonly cableId: EntityId }
      | {
          readonly type: 'new';
          readonly device: NewOwnerDeviceInput;
          readonly cableTypeId: EntityId | null;
        };
    readonly assignCrossedWires: boolean;
    readonly strategy: CoreAssignmentStrategy;
    readonly layerId?: EntityId | undefined;
  }): Command;
  createCableType(input: Omit<CableType, 'id'>): Command;
  updateCableType(id: EntityId, patch: Partial<Omit<CableType, 'id'>>): Command;
  /** Nur unbenutzte Typen (`Cable.cableTypeId`), sonst `reason: 'typeInUse'`. */
  deleteCableType(id: EntityId): Command;
}

/** core: Leitungen einer Seite, die die Strecke schneiden, sortiert nach Abstand des Schnittpunkts von `start`. */
export type FindWiresCrossingSegment = (
  state: DocumentState,
  pageId: EntityId,
  start: Point,
  end: Point,
) => readonly { readonly wireId: EntityId; readonly point: Point }[];
