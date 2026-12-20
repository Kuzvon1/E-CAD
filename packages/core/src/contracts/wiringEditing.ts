import type { Command } from './commands';
import type { EntityId } from './document';
import type { Coord, Point } from './geometry';
import type {
  JunctionStyle,
  PotentialDefinition,
  WireAttributes,
  WireDirection,
  WireEnd,
  WireLabelPlacement,
  WireNumberingSettings,
  WireObject,
  WireRoutingMode,
} from './wiring';

/**
 * Bearbeitungsoperationen M3: Leitungen ziehen, Abzweige, Verbinder, Potenziale, Nummerierung
 * (docs/adr/0024-auto-routing-und-leitungsbearbeitung.md, 0021-leitungsattribute-und-nummerierung.md).
 *
 * Alle Änderungen sind Commands (commands.ts): undo-fähig, persistiert, ein Undo-Schritt je Befehl.
 * Implementierung in core (`packages/core/src/commands/wires.ts`, `connectors.ts`, `potentials.ts`,
 * `numbering.ts`). Erwartbare Fehler → `INVALID_DOCUMENT_CHANGE` mit `params.reason`
 * (i18n Gruppe commandErrors; Gründe unten je Befehl).
 */

// ---------------------------------------------------------------------------
// Leitungen ziehen
// ---------------------------------------------------------------------------

/**
 * Ziel eines Leitungsendes beim Zeichnen:
 * - ein `WireEnd` (Anschluss, Knoten, Verbinder, freier Punkt), oder
 * - `onWire`: Punkt auf einer vorhandenen Leitung derselben Seite. Der Befehl teilt die Leitung dort in
 *   zwei (Attribute und Nummer bleiben an beiden Teilen, `label` nur am ersten), legt einen Knoten mit
 *   `WireSettings.junctionStyle` an und verankert das neue Ende am Knoten – alles im selben ChangeSet.
 *   Liegt der Punkt auf einem vorhandenen Knoten oder Leitungsende, wird dieser Anker verwendet.
 */
export type WireEndTarget =
  WireEnd | { readonly type: 'onWire'; readonly wireId: EntityId; readonly point: Point };

export interface DrawWireInput {
  readonly pageId: EntityId;
  /** Standard: mitgelieferter Layer `wires`. */
  readonly layerId?: EntityId;
  readonly from: WireEndTarget;
  readonly to: WireEndTarget;
  /**
   * Innere Knickpunkte (Seitenkoordinaten, werden gerundet). Fehlt das Feld, routet der Befehl selbst
   * (`buildRouteRequest` + `routeOrthogonal`) und setzt `routing: 'auto'`.
   */
  readonly vertices?: readonly Point[];
  /** Standard: `WireSettings.defaultRouting` (bei übergebenen `vertices` immer `manual`). */
  readonly routing?: WireRoutingMode;
  /** Standard: `DefaultWireAttributes` mit `WireSettings.defaultCrossSection`/`defaultColor`. */
  readonly attributes?: Partial<WireAttributes>;
}

/** Änderbare Felder einer Leitung (Geometrie über eigene Befehle). */
export interface WirePatch {
  readonly attributes?: Partial<WireAttributes>;
  readonly stroke?: WireObject['stroke'];
  readonly label?: WireLabelPlacement | null;
  readonly layerId?: EntityId;
  readonly routing?: WireRoutingMode;
}

// ---------------------------------------------------------------------------
// Verbinder und Potenziale
// ---------------------------------------------------------------------------

/** Potenzial eines neuen Potenzialverbinders: vorhanden oder im selben ChangeSet neu angelegt. */
export type PotentialAssignment =
  | { readonly type: 'existing'; readonly potentialId: EntityId }
  | { readonly type: 'new'; readonly definition: Omit<PotentialDefinition, 'id'> };

export interface PlacePotentialConnectorInput {
  readonly pageId: EntityId;
  /** Standard: mitgelieferter Layer `connectors`. */
  readonly layerId?: EntityId;
  readonly position: Point;
  readonly direction: WireDirection;
  readonly potential: PotentialAssignment;
}

export interface PlaceContinuationInput {
  readonly pageId: EntityId;
  readonly layerId?: EntityId;
  readonly position: Point;
  readonly direction: WireDirection;
  readonly name: string;
}

export interface ConnectorPatch {
  /** Nur Potenzialverbinder. */
  readonly potentialId?: EntityId;
  /** Nur Unterbrechungsstellen. */
  readonly name?: string;
  readonly direction?: WireDirection;
  readonly label?: WireLabelPlacement | null;
  readonly layerId?: EntityId;
}

export type PotentialPatch = Partial<Omit<PotentialDefinition, 'id'>>;

// ---------------------------------------------------------------------------
// Nummerierung
// ---------------------------------------------------------------------------

/**
 * Welche Nummern ersetzt werden:
 * - `none`: nur Leitungen ohne Nummer (`numberSource = 'none'`) bekommen eine.
 * - `auto`: zusätzlich automatisch vergebene werden neu vergeben (manuelle bleiben).
 * - `all`: alle, auch manuelle.
 */
export const WireNumberOverwriteModes = ['none', 'auto', 'all'] as const;
export type WireNumberOverwriteMode = (typeof WireNumberOverwriteModes)[number];

export type WireNumberingScope =
  | { readonly type: 'project' }
  | { readonly type: 'pages'; readonly pageIds: readonly EntityId[] }
  | { readonly type: 'wires'; readonly wireIds: readonly EntityId[] };

/**
 * Nummerieren (ADR 0021). Reihenfolge deterministisch: Netze (bzw. Leitungen bei `perWire`) nach ihrem
 * Bezugspunkt = kleinster Beschriftungs-Ankerpunkt ihrer Leitungen im Bereich, sortiert nach
 * (Seitenbaum-Reihenfolge, x, y) – also spaltenweise wie Strompfade gelesen werden. Im Modus `perNet`
 * bekommt jede Leitung des Netzes im Bereich dieselbe Nummer; hat das Netz bereits eine Nummer, die nicht
 * ersetzt werden darf, übernehmen die übrigen Leitungen diese. Vergebene Nummern kollidieren nie mit
 * vorhandenen, nicht ersetzten Nummern anderer Netze: Der Zähler überspringt sie; ist ein Potenzialname
 * (`potentialNets: 'potentialName'`) bereits als nicht ersetzte Nummer eines Netzes ohne dieses Potenzial
 * vergeben, wird der Befehl abgelehnt (`wireNumberCollision`, `params.number`), nie still umbenannt.
 * Netze mit demselben Potenzial tragen dessen Namen gemeinsam; das ist keine Kollision.
 */
export interface WireNumberingRequest {
  readonly scope: WireNumberingScope;
  readonly overwrite: WireNumberOverwriteMode;
  /** Abweichende Einstellungen nur für diesen Lauf; Standard `ProjectSettings.wires.numbering`. */
  readonly settings?: WireNumberingSettings;
}

// ---------------------------------------------------------------------------
// Fabrikfunktionen
// ---------------------------------------------------------------------------

/**
 * Fabrikfunktionen, die core bereitstellt. Jede liefert einen `Command`.
 * Gründe (`params.reason`): `lockedLayer`, `unknownObject`, `wrongPage` (Anker auf anderer Seite),
 * `sameAnchor`, `junctionFull` (mehr als `JunctionLimits.maxWires`), `unknownConnection`,
 * `duplicatePotentialName`, `potentialInUse`, `invalidWireNumberTemplate`, `invalidName`, `degenerateWire`
 * (Start = Ziel ohne Knick).
 */
export interface WiringCommandFactories {
  drawWire(input: DrawWireInput): Command;
  /** Mehrere Leitungen in einem Schritt (z. B. drei Phasen parallel ziehen). */
  drawWires(inputs: readonly DrawWireInput[]): Command;
  updateWires(wireIds: readonly EntityId[], patch: WirePatch): Command;
  /**
   * Verschiebt ein inneres Segment senkrecht zu seiner Richtung um `offset` (1/100 mm, gerundet);
   * angrenzende Segmente werden verlängert/verkürzt, Endsegmente bekommen einen zusätzlichen Knick.
   * Setzt `routing: 'manual'`.
   */
  moveWireSegment(wireId: EntityId, segmentIndex: number, offset: Coord): Command;
  /** Ersetzt die Knickpunkte (Bearbeiten per Griff). Setzt `routing: 'manual'`. */
  setWireVertices(wireId: EntityId, vertices: readonly Point[]): Command;
  /** Routet die Leitungen neu (`routing: 'auto'`). */
  rerouteWires(wireIds: readonly EntityId[]): Command;
  /** Verankert ein freies Ende neu (z. B. nach dem Löschen eines Symbols an einen neuen Anschluss). */
  reconnectWireEnd(wireId: EntityId, end: 'from' | 'to', target: WireEndTarget): Command;
  updateJunction(junctionId: EntityId, patch: { readonly style: JunctionStyle }): Command;
  placePotentialConnector(input: PlacePotentialConnectorInput): Command;
  placeContinuation(input: PlaceContinuationInput): Command;
  updateConnector(connectorId: EntityId, patch: ConnectorPatch): Command;
  createPotential(definition: Omit<PotentialDefinition, 'id'>): Command;
  /** Name eindeutig (`duplicatePotentialName`). */
  updatePotential(potentialId: EntityId, patch: PotentialPatch): Command;
  /** Nur unbenutzte (`potentialInUse`). */
  deletePotentials(potentialIds: readonly EntityId[]): Command;
  numberWires(request: WireNumberingRequest): Command;
  /** Setzt `number = ''`, `numberSource = 'none'`. */
  removeWireNumbers(wireIds: readonly EntityId[]): Command;
}

/**
 * Pflichten der VORHANDENEN Befehle aus M1/M2 (Implementierung T1b, Tests je Regel). Leitungen bleiben
 * so immer gültig verankert; Undo stellt alles in einem Schritt wieder her.
 *
 * 1. Verschieben/Drehen/Spiegeln (`moveObjects`, `transformObjects`): Leitungen, deren BEIDE Anker
 *    (bzw. freie Enden) mitbewegt werden oder die selbst ausgewählt sind und deren Anker mitbewegt werden,
 *    werden als Ganzes transformiert. Leitungen mit genau einem bewegten Anker: `auto` → neu routen,
 *    `manual` → `adjustRoute`. Eine allein verschobene Leitung verschiebt ihre Knickpunkte; verankerte
 *    Enden bleiben, die Anschlusssegmente werden per `adjustRoute` orthogonal ergänzt.
 * 2. Löschen (`deleteObjects`, `deleteDevices`, Seite löschen): Leitungsenden an gelöschten Objekten
 *    werden `free` an ihrer letzten Position. Knoten, an denen danach keine Leitung mehr hängt, werden
 *    mitgelöscht. Knoten mit genau zwei Leitungen bleiben (kein automatisches Zusammenführen in M3).
 *    Seite löschen löscht alle Leitungen/Knoten/Verbinder der Seite.
 * 3. Zwischenablage (`copyToClipboard`, `pasteObjects`, `duplicateObjects`): Leitungen werden kopiert,
 *    wenn sie ausgewählt sind; Anker auf ebenfalls kopierte Objekte werden auf die neuen IDs umgesetzt,
 *    Anker auf nicht kopierte Objekte werden `free`. Leitungsnummern werden beim Einfügen geleert
 *    (`numberSource = 'none'`), Attribute bleiben. Potenzialverbinder bringen ihre Potenzialdefinition mit
 *    (`ClipboardPayload.potentials`); im Ziel wird eine gleichnamige verwendet, sonst angelegt.
 * 4. Projektsymbole (`updateProjectSymbolsFromLibrary`, `upsertProjectSymbol`): Anker auf entfallene
 *    Anschluss-IDs werden `free` (an der alten Position); verschobene Anschlüsse ziehen die Leitungen wie
 *    in Regel 1 nach.
 * 5. `updateObjects` (z. B. Lage über das Eigenschaftenfenster) wie Regel 1; `duplicatePage` kopiert
 *    Leitungen, Knoten und Verbinder der Seite mit umgesetzten Ankern (alle Anker liegen auf der Seite).
 * 6. `updateSymbolInstance`, `assignDevice`, `setMainSymbol`, `changeLayer` ändern keine Anker.
 */
export const WireConsistencyAffectedCommands = [
  'moveObjects',
  'updateObjects',
  'transformObjects',
  'deleteObjects',
  'deleteDevices',
  'deletePage',
  'duplicatePage',
  'copyToClipboard',
  'pasteObjects',
  'duplicateObjects',
  'updateProjectSymbolsFromLibrary',
  'upsertProjectSymbol',
] as const;
