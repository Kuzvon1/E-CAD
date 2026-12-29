import type { ChangeSet } from './changes';
import type { Command, DocumentState } from './commands';
import type { EntityId } from './document';
import type { EcadResult } from './errors';
import type { Box, Point } from './geometry';
import type { SymbolDefinition, SymbolPlacement } from './symbol';
import type { WireDirection, WireEnd } from './wiring';

/**
 * Symbol in eine Leitung setzen (ADR 0082) und fluchtende Anschlüsse verbinden (ADR 0083), M13.
 *
 * Vorschau und Befehl rufen dieselbe Funktion `PlanPlacementWiring` auf: die Vorschau mit gedachten Teilen, der Befehl
 * `wirePlacedObjects` mit den eben angelegten Objekten. Gleiche Lage → gleicher Plan (Property-Test).
 *
 * Der Plan ist rein und ändert nichts. Er lehnt nie ab: Was nicht geht, fehlt im Plan, und das Symbol wird trotzdem gesetzt.
 */

// --- Eingaben ---------------------------------------------------------------------------------------

/** Potenzial zum Vergleichen: `PotentialDefinition.id`, für ein noch nicht angelegtes `new:<Name>`. */
export type PotentialKey = string;

/** Gesetztes oder gedachtes Teil. `ref` ist die Objekt-ID, in der Vorschau ein frei gewählter Schlüssel. */
export type PlacementPart =
  | {
      readonly kind: 'symbol';
      readonly ref: string;
      readonly definition: SymbolDefinition;
      readonly placement: SymbolPlacement;
    }
  | {
      readonly kind: 'potentialConnector';
      readonly ref: string;
      readonly position: Point;
      readonly direction: WireDirection;
      readonly potential: PotentialKey;
    }
  | {
      readonly kind: 'continuation';
      readonly ref: string;
      readonly position: Point;
      readonly direction: WireDirection;
      readonly name: string;
    };

/** Fläche der Seite nach Objekten absuchen (core `createPageQueries`, über den R-Baum). */
export interface PageAreaQuery {
  /**
   * Alle Objekte, deren Hüllkörper `box` berührt, auch auf gesperrten und unsichtbaren Layern, unsortiert. Anders als
   * `visibleObjects` und `selectInBox` ohne Filter: Auch Unsichtbares liegt „dazwischen“.
   */
  objectIdsInBox(pageId: EntityId, box: Box): readonly EntityId[];
}

/**
 * Leiter: alle Netze und offenen Anschlüsse, die über Schaltglieder (in BELIEBIGER Richtung und Schaltstellung)
 * zusammenkommen können. Gleiche `key` = derselbe Leiter.
 */
export interface Conductor {
  readonly key: string;
  /** Direkte Potenziale aller Netze des Leiters. */
  readonly potentials: ReadonlySet<PotentialKey>;
}

/**
 * Netz im Sinn der Netzliste (Leitungen, Brücken, Leistenzuordnung und -brücken, Verbinder) bzw. die
 * entsprechende Gruppe noch unverdrahteter Anschlüsse.
 */
export interface ConductingNet {
  readonly key: string;
  /** Direkte Potenziale dieses Netzes. */
  readonly potentials: ReadonlySet<PotentialKey>;
  readonly conductor: Conductor;
}

/**
 * Lesezugriff des Plans. Die Oberfläche baut ihn aus `PageQueries` und `ConnectivityEngine` und reicht ihn an den Befehl
 * weiter; ohne ihn baut der Befehl selbst einen (vollständige Berechnung, für Tests und Plugins).
 */
export interface PlacementWiringLookup extends PageAreaQuery {
  /** Zustand, zu dem die Antworten gehören. Objekte, die es dort noch nicht gibt, kennt der Zugriff nicht. */
  readonly state: DocumentState;
  netOfPin(objectId: EntityId, connectionId: string): ConductingNet;
  /** Netz einer Leitung, eines Knotens, Potenzialverbinders oder einer Unterbrechungsstelle. */
  netOfObject(objectId: EntityId): ConductingNet;
  /** Netz der Unterbrechungsstellen dieses Namens (leer, wenn es noch keine gibt). */
  netOfContinuation(name: string): ConductingNet;
  /** Netz dieses Potenzials (nur das Potenzial, wenn es noch kein Netz hat). */
  netOfPotential(potential: PotentialKey): ConductingNet;
}

export interface PlacementWiringOptions {
  /** 13.3: Leitungen auftrennen. `Strg` schaltet es für diesen Klick ab. */
  readonly insertIntoWires: boolean;
  /**
   * 13.4: fluchtende Anschlüsse verbinden. Schalter der App-Einstellung, `Strg` schaltet es für diesen Klick ab. Beim
   * Verschieben und Einfügen immer `false`.
   */
  readonly autoConnect: boolean;
}

export interface PlacementWiringRequest {
  readonly pageId: EntityId;
  /** Reihenfolge ohne Einfluss auf das Ergebnis. */
  readonly parts: readonly PlacementPart[];
  readonly options: PlacementWiringOptions;
  /**
   * Objekte, die der Plan übergeht: die Teile selbst und alles, was mit ihnen gesetzt oder bewegt wird (z. B.
   * mitverschobene Leitungen).
   */
  readonly ignoreIds?: ReadonlySet<EntityId>;
}

// --- Plan -------------------------------------------------------------------------------------------

/**
 * Gegenüberliegende Anschlüsse eines Symbols: gleiche Achse, Abgangsrichtungen voneinander weg, jeder Anschluss in
 * höchstens einem Paar, bei mehreren Möglichkeiten der kleinste Abstand. Wechsler haben keins. Reihenfolge:
 * oben vor unten bzw. links vor rechts, Paare nach Lage. Nach Drehen und Spiegeln.
 */
export type ResolveOppositePins = (
  definition: SymbolDefinition,
  placement: SymbolPlacement,
) => readonly OppositePins[];

export interface OppositePins {
  readonly first: { readonly connectionId: string; readonly position: Point };
  readonly second: { readonly connectionId: string; readonly position: Point };
}

/** Ein Pol in einer Leitung, gesehen in Laufrichtung der Leitung (`from` → `to`). */
export interface WireCut {
  readonly ref: string;
  /** Anschluss, an dem der erste Teil endet. */
  readonly enterConnectionId: string;
  /** Anschluss, an dem der zweite Teil beginnt. */
  readonly exitConnectionId: string;
  readonly enter: Point;
  readonly exit: Point;
  /** Index des Segments im Linienzug, auf dem beide Anschlüsse liegen. */
  readonly segment: number;
}

/**
 * Leitung, die aufgetrennt wird. Bedingungen je Pol: beide Anschlüsse frei und auf DEMSELBEN geraden Segment, in genau
 * einer Leitung, Layer sichtbar und nicht gesperrt. Ein Knick genau am Anschluss ist erlaubt. Endet die Leitung genau am
 * Anschluss:
 * - freies Ende: Der Teil entfällt, der Anschluss tritt an die Stelle des Endes.
 * - Knoten: Der Anschluss übernimmt alle Leitungen des Knotens, der Knoten entfällt (`absorbedJunctionIds`).
 * - Anschluss eines anderen Symbols oder Verbinder: Der Pol bleibt offen.
 */
export interface WireInsertion {
  readonly wireId: EntityId;
  /** In Laufrichtung sortiert, überschneiden sich nicht. */
  readonly cuts: readonly WireCut[];
  /** Verbleibende Teile als Linienzüge; leere Teile fehlen. Der erste behält die ID der Leitung. */
  readonly pieces: readonly (readonly Point[])[];
  readonly absorbedJunctionIds: readonly EntityId[];
}

export type PlannedAnchor =
  | { readonly type: 'part'; readonly ref: string; readonly connectionId: string | null }
  | { readonly type: 'existing'; readonly end: WireEnd };

/** Neue gerade Leitung. `from` ist das obere bzw. linke Ende. */
export interface PlannedConnection {
  readonly from: PlannedAnchor;
  readonly to: PlannedAnchor;
  readonly points: readonly [Point, Point];
}

export interface PlacementWiringPlan {
  readonly insertions: readonly WireInsertion[];
  readonly connections: readonly PlannedConnection[];
}

/**
 * Reihenfolge: erst Einsetzen, dann Verbinden mit den Anschlüssen, die danach noch frei sind.
 *
 * Verbinden, je freiem Anschluss von oben nach unten, dann von links nach rechts:
 * - Partner ist der nächste Anschluss oder Verbinder in Abgangsrichtung, genau in der Flucht, mit entgegengesetzter
 *   Richtung und ohne Leitung. Er darf auch zu einem anderen gesetzten Teil gehören, nie zum selben Symbol.
 * - Dazwischen liegt nichts: keine Symbolgrafik, kein Anschluss, kein Verbinder, kein Knoten und keine Leitung, auch
 *   keine kreuzende. Grafik, Texte, Maße, Kabellinien und Schrankansichten zählen nicht.
 * - Liegt am Anschluss selbst schon eine Leitung, ein Knoten oder ein fremder Anschluss, bleibt er offen.
 * - Potenzialregel (`PotentialGroups`, ADR 0083): die beiden Netze haben zusammen höchstens ein direktes Potenzial,
 *   und ihre Leiter haben zusammen höchstens eines, oder es sind verschiedene Leiter und einer hat keines. Bereits
 *   geplante Verbindungen und die Durchgänge der gesetzten Teile zählen mit.
 * - Dasselbe gilt beim Einsetzen, wenn das Symbol schon selbst an einem Netz hängt (Leistenzuordnung).
 * - Nur auf Seiten, die zur Netzliste zählen (`isElectricalPage`).
 */
export type PlanPlacementWiring = (
  lookup: PlacementWiringLookup,
  request: PlacementWiringRequest,
) => PlacementWiringPlan;

// --- Befehle ---------------------------------------------------------------------------------------

export interface WirePlacedObjectsInput extends PlacementWiringOptions {
  /** Symbole und Verbinder einer Seite. Symbole mit einer Leitung an irgendeinem Anschluss werden übergangen. */
  readonly objectIds: readonly EntityId[];
  /** Mitgesetzte oder mitbewegte Objekte, siehe `PlacementWiringRequest.ignoreIds`. */
  readonly ignoreIds?: ReadonlySet<EntityId>;
  /**
   * Zugriff der Vorschau. Gilt, wenn `lookup.state` der Zustand des Befehls ist oder genau eine `revision` davor liegt
   * und `objectIds` dort noch fehlen (Befehlsfolge: erst anlegen, dann verbinden). Sonst rechnet der Befehl selbst.
   */
  readonly lookup?: PlacementWiringLookup;
}

/** Schritt einer Befehlsfolge: bekommt alle bisherigen Änderungen, `null` = nichts zu tun. */
export type CommandStep = (state: DocumentState, changes: ChangeSet) => Command | null;

export interface PlacementWiringCommandFactories {
  /**
   * Plant mit `PlanPlacementWiring` und führt aus. Teile beim Auftrennen: Querschnitt, Farbe, Strich, Layer, Führung und
   * `label.visible` gelten auf beiden, `label.offset` nur auf dem ersten. Nummer und Ader nach ADR 0082. Neue Leitungen
   * entstehen wie mit `drawWires` (Vorgaben des Projekts, Nummerieren beim Zeichnen).
   */
  wirePlacedObjects(input: WirePlacedObjectsInput): Command;
  /**
   * `Löschen und Leitung schließen` (ADR 0082). Prüft mit `CheckCloseWires`; Ablehnung → `INVALID_DOCUMENT_CHANGE` mit
   * `params.reason = 'closeWires.<Grund>'`.
   */
  deleteAndCloseWires(objectIds: readonly EntityId[]): Command;
  /**
   * Mehrere Befehle als einer: ein ChangeSet, ein Undo-Schritt. Schlägt einer fehl, ändert sich nichts. So bleibt der
   * Weg über `DocumentAdapter.execute` samt Nachholen nach der Freigabesperre.
   */
  sequenceCommands(labelKey: string, first: Command, ...rest: readonly CommandStep[]): Command;
}

// --- Löschen und Leitung schließen -----------------------------------------------------------------

/**
 * - `notASymbol`: Auswahl enthält etwas anderes als Symbole.
 * - `nothingToClose`: kein Paar mit Leitungen auf beiden Seiten.
 * - `otherPinsWired`: Anschluss außerhalb der Paare trägt eine Leitung.
 * - `tooManyWires`: auf beiden Seiten eines Paars mehr als eine Leitung, oder der Knoten würde zu voll.
 * - `loop`: beide Seiten sind dieselbe Leitung oder enden am selben Anker.
 * - `differentPotentials`: Die Seiten haben ohne das Symbol verschiedene Potenziale (Kurzschluss).
 * - `differentCores`: Die Teile tragen verschiedene Kabeladern.
 * - `locked`: Symbol oder Leitung liegt auf einem gesperrten Layer.
 */
export const CloseWiresReasons = [
  'notASymbol',
  'nothingToClose',
  'otherPinsWired',
  'tooManyWires',
  'loop',
  'differentPotentials',
  'differentCores',
  'locked',
] as const;
export type CloseWiresReason = (typeof CloseWiresReasons)[number];

/** Für Menü und Befehl. Fehler wie bei `deleteAndCloseWires`. */
export type CheckCloseWires = (
  state: DocumentState,
  objectIds: readonly EntityId[],
) => EcadResult<void>;

// --- Hinweise --------------------------------------------------------------------------------------

/**
 * Was der Anwender nach dem Befehl erfahren muss (Statuszeile), aus der Änderung berechnet:
 * - `numberCleared`: Leitungen, die ihre Nummer verloren haben.
 * - `coreReleased`: Leitungsteile, die keine Kabelader mehr tragen.
 * - `attributesDiffered`: Beim Schließen waren Querschnitt oder Farbe verschieden, es gelten die der ersten Leitung.
 */
export const WiringNoticeKinds = ['numberCleared', 'coreReleased', 'attributesDiffered'] as const;
export type WiringNoticeKind = (typeof WiringNoticeKinds)[number];

export interface WiringNotice {
  readonly kind: WiringNoticeKind;
  readonly count: number;
}

export type FindWiringNotices = (
  before: DocumentState,
  changes: ChangeSet,
) => readonly WiringNotice[];

/** Zusatz je Mausbewegung auf der Seite mit 2 000 Symbolen und 3 000 Leitungen (A6; Schrittbudget 33 ms bleibt). */
export const PlacementWiringBudget = { planMs: 4 } as const;
