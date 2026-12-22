import type { Command, DocumentState } from './commands';
import type { EntityId, PageFormatId, PageObjectBase, PageOrientation } from './document';
import type { Coord, Point } from './geometry';
import type { SymbolRotation } from './symbol';
import type { CrossSection } from './wiring';

/**
 * Schaltschrankaufbau 2D (M8): gespeicherte Daten und Befehle. Entscheidungen: docs/adr/0045-schrankmodell.md,
 * 0046-bauteilmasse-im-schrank.md, 0047-aufbauplan-ansicht-und-massstab.md; Persistenz
 * docs/adr/0050-persistenz-migration-9.md. Abgeleitetes steht in cabinetLayout.ts.
 *
 * Grundsätze:
 * - Alle Maße im Schrank sind WIRKLICHE Maße in 1/100 mm, Ursprung links oben auf der Montagefläche, y nach
 *   unten. Sie hängen nicht vom Maßstab des Aufbauplans ab.
 * - Ein **Schrank** (`Cabinet`) hat Montageflächen (`CabinetSurface`: Montageplatte, Tür, Seitenwand). Jede
 *   Fläche trägt Hutschienen (`CabinetRail`) und Kabelkanäle (`CabinetDuct`).
 * - Eine **Platzierung** (`CabinetPlacement`) verbindet EIN Betriebsmittel mit einer Schiene oder Fläche.
 *   Klemmenleisten und SPS-Baugruppen sind Betriebsmittel und werden genauso platziert.
 * - Bauteilmaße werden nie hier gespeichert. Sie kommen aus dem Projektartikel (`ResolveCabinetDeviceSize`).
 * - Der **Aufbauplan** ist eine Seite mit Ansichten (`CabinetViewObject`), die eine Fläche maßstäblich zeigen.
 */

// ---------------------------------------------------------------------------
// Entitäten
// ---------------------------------------------------------------------------

/** Schrank (Entität `cabinet`). */
export interface Cabinet {
  readonly id: EntityId;
  /** Projektweit eindeutig, z. B. `Schaltschrank S1`. */
  readonly name: string;
  readonly description: string;
  /**
   * Ortsknoten (+), dessen Betriebsmittel in diesen Schrank gehören (`null` = Betriebsmittel ohne Ort). Je Ort
   * höchstens ein Schrank, auch für `null`. Unterorte gehören dazu, außer sie haben einen eigenen Schrank.
   */
  readonly locationNodeId: EntityId | null;
  /** Außenmaße des Gehäuses, nur Angabe im Aufbauplan; `null` = unbekannt. */
  readonly outerWidth: Coord | null;
  readonly outerHeight: Coord | null;
  readonly outerDepth: Coord | null;
}

/** Art der Montagefläche. Nur ergänzen, nie umbenennen (steht in Projektdateien). */
export const CabinetSurfaceKinds = ['mountingPlate', 'door', 'sidePanel'] as const;
export type CabinetSurfaceKind = (typeof CabinetSurfaceKinds)[number];

/**
 * Montagefläche (Entität `cabinetSurface`). Blickrichtung: immer auf die bestückte Seite aus Sicht des
 * Bedieners, die Tür also von AUSSEN (Lage der Bohrungen für Leuchten und Taster).
 */
export interface CabinetSurface {
  readonly id: EntityId;
  readonly cabinetId: EntityId;
  readonly kind: CabinetSurfaceKind;
  /** Eindeutig je Schrank, z. B. `Montageplatte`. */
  readonly name: string;
  readonly width: Coord;
  readonly height: Coord;
  /** Nutzbare Aufbautiefe; `null` = Tiefe wird nicht geprüft. */
  readonly availableDepth: Coord | null;
  /** Stelle, an der Leitungen auf eine andere Fläche übergehen (z. B. Scharnierseite der Tür). */
  readonly wireTransition: Point;
  /** Reihenfolge der Flächen (aufsteigend, Gleichstand nach `id`). */
  readonly sortIndex: number;
}

export const CabinetOrientations = ['horizontal', 'vertical'] as const;
export type CabinetOrientation = (typeof CabinetOrientations)[number];

/** Hutschiene (Entität `cabinetRail`). */
export interface CabinetRail {
  readonly id: EntityId;
  readonly surfaceId: EntityId;
  /** Eindeutig je Fläche, z. B. `TS1`. */
  readonly name: string;
  readonly orientation: CabinetOrientation;
  /** Linke obere Ecke. */
  readonly position: Point;
  /** Ausdehnung längs der Ausrichtung. */
  readonly length: Coord;
  /** Breite des Profils quer zur Ausrichtung, z. B. 3500. */
  readonly profileWidth: Coord;
}

/** Kabelkanal (Entität `cabinetDuct`). */
export interface CabinetDuct {
  readonly id: EntityId;
  readonly surfaceId: EntityId;
  /** Eindeutig je Fläche, z. B. `KK1`. */
  readonly name: string;
  readonly orientation: CabinetOrientation;
  readonly position: Point;
  readonly length: Coord;
  /** Breite in der Ansicht, quer zur Ausrichtung. */
  readonly faceWidth: Coord;
  /** Tiefe (Höhe über der Fläche). Kanalquerschnitt = `faceWidth` × `depth`. */
  readonly depth: Coord;
  /** Zulässiger Füllgrad in %; `null` = `CabinetSettings.ductMaxFillPercent`. */
  readonly maxFillPercent: number | null;
}

/** Mindestabstände in Bauteillage (drehen mit dem Bauteil), je ≥ 0. */
export interface CabinetClearance {
  readonly top: Coord;
  readonly right: Coord;
  readonly bottom: Coord;
  readonly left: Coord;
}

/**
 * Montageart:
 * - `rail`: auf der Hutschiene. `offset` = Abstand vom Schienenanfang (links bzw. oben) zur vorderen Kante des
 *   Bauteils. Quer sitzt die Bauteilmitte auf der Schienenachse, verschoben um `axisOffset` (positiv = nach
 *   unten bzw. rechts). Auf senkrechten Schienen ist das Bauteil um 90° gedreht.
 * - `surface`: direkt auf der Fläche. `position` = linke obere Ecke des GEDREHTEN Rechtecks.
 * - `notMounted`: gehört trotz passendem Ort nicht in den Schrankaufbau (erscheint nicht als „nicht platziert“).
 */
export type CabinetMount =
  | {
      readonly type: 'rail';
      readonly railId: EntityId;
      readonly offset: Coord;
      readonly axisOffset: Coord;
    }
  | {
      readonly type: 'surface';
      readonly surfaceId: EntityId;
      readonly position: Point;
      readonly rotation: SymbolRotation;
    }
  | { readonly type: 'notMounted' };

/** Platzierung (Entität `cabinetPlacement`). Je Betriebsmittel höchstens eine; Kabel sind ausgeschlossen. */
export interface CabinetPlacement {
  readonly id: EntityId;
  /** `Device.id`, eindeutig. */
  readonly deviceId: EntityId;
  readonly mount: CabinetMount;
  /** Eigene Mindestabstände; `null` = `CabinetSettings.defaultClearance`. */
  readonly clearance: CabinetClearance | null;
}

// ---------------------------------------------------------------------------
// Ansicht im Aufbauplan (Seitenobjekt)
// ---------------------------------------------------------------------------

/**
 * Automatische Maßketten einer Ansicht. Nur ergänzen, nie umbenennen.
 * - `overall`: Breite und Höhe der Fläche.
 * - `rails`: Lage der Schienenachsen, Beginn und Länge der Schienen.
 * - `surfaceItems`: Mitten der direkt auf der Fläche montierten Bauteile (Bohrbild).
 */
export const CabinetDimensionSets = ['overall', 'rails', 'surfaceItems'] as const;
export type CabinetDimensionSet = (typeof CabinetDimensionSets)[number];

/**
 * Maßstäbliche Ansicht einer Montagefläche (Seitenobjekt `cabinetView`, Layer `cabinet`). Inhalt, Maße und
 * Überschrift werden aus dem Modell berechnet (`LayoutCabinetView`). Mehrere Ansichten derselben Fläche sind
 * erlaubt. Blattkoordinate = `position` + gerundet(Schrankmaß / `scale`).
 */
export interface CabinetViewObject extends PageObjectBase {
  readonly kind: 'cabinetView';
  readonly surfaceId: EntityId;
  /** Linke obere Ecke der Fläche auf dem Blatt. */
  readonly position: Point;
  /** Maßstabsnenner: 5 = 1:5. Ganzzahl 1..`CabinetLimits.maxScale`. */
  readonly scale: number;
  /** Ohne Wiederholung, in der Reihenfolge von `CabinetDimensionSets`. */
  readonly dimensions: readonly CabinetDimensionSet[];
}

export const CabinetScalePresets = [1, 2, 5, 10, 15, 20] as const;

// ---------------------------------------------------------------------------
// Grenzen und Einstellungen
// ---------------------------------------------------------------------------

export const CabinetLimits = {
  /** Namen: 1..64 Zeichen, einzeilig, ohne Leerzeichen am Rand. */
  namePattern: '^\\S(?:[^\\r\\n\\t]{0,62}\\S)?$',
  descriptionMaxLength: 200,
  /** Kleinstes Maß von Fläche, Schiene und Kanal (1 mm) und größtes (10 m). */
  minExtent: 100,
  maxExtent: 1_000_000,
  maxClearance: 100_000,
  maxScale: 100,
  maxCabinets: 500,
  maxSurfacesPerCabinet: 20,
  maxRailsPerSurface: 200,
  maxDuctsPerSurface: 200,
  maxWireDiameters: 50,
  /** 100 mm. */
  maxWireDiameter: 10_000,
  sortIndexStep: 10,
} as const;

/** Außendurchmesser einer Einzelader mit Isolierung zu einem Leiterquerschnitt. */
export interface WireOuterDiameter {
  readonly crossSection: CrossSection;
  readonly diameter: Coord;
}

/**
 * Anschlüsse am selben Potenzial im Schrank (z. B. 0V an fünf Geräten), im Schaltplan nur über
 * Potenzialverbinder gezeichnet:
 * - `chain`: als Kette von Gerät zu Gerät vorschlagen (ADR 0049).
 * - `asDrawn`: je Anschluss eine Zeile „nach 0V“ ohne Länge.
 */
export const CabinetPotentialWirings = ['chain', 'asDrawn'] as const;
export type CabinetPotentialWiring = (typeof CabinetPotentialWirings)[number];

/** `ProjectSettings.cabinet` (nach Integration, Migration 9). Alle Werte sind Annahmen des Anwenders. */
export interface CabinetSettings {
  /** Ersatzmaße für Bauteile ohne Artikelmaße; die Ansicht zeichnet sie gestrichelt mit `?`. */
  readonly fallbackWidth: Coord;
  readonly fallbackHeight: Coord;
  /** Ersatzbreite für Klemmen und Leerplätze ohne Maß. */
  readonly fallbackTerminalWidth: Coord;
  /** Ersatzbreite für übriges Leistenzubehör ohne Maß. */
  readonly fallbackAccessoryWidth: Coord;
  readonly defaultClearance: CabinetClearance;
  /** Überlappungen bis zu diesem Maß gelten als Berührung. */
  readonly collisionTolerance: Coord;
  /** 1..100. */
  readonly ductMaxFillPercent: number;
  /** Aufsteigend nach Querschnitt, ohne Wiederholung. Zwischenwerte: nächstgrößerer Eintrag. */
  readonly wireDiameters: readonly WireOuterDiameter[];
  /** Zuschlag je Leitungsende (Anschluss im Gerät, Abisolieren). */
  readonly lengthEndAllowance: Coord;
  /** Zuschlag je Übergang auf eine andere Fläche (Schleife zur Tür). */
  readonly lengthTransitionAllowance: Coord;
  /** Reserve auf die Gesamtlänge in %, 0..100. */
  readonly lengthReservePercent: number;
  readonly potentialWiring: CabinetPotentialWiring;
}

/**
 * Startwerte. Es sind runde Praxisannahmen, KEINE Norm- oder Herstellerwerte; der Anwender passt sie je Projekt
 * an seine Leitungen und Kanäle an.
 */
export const DefaultCabinetSettings: CabinetSettings = {
  fallbackWidth: 4_500,
  fallbackHeight: 8_000,
  fallbackTerminalWidth: 600,
  fallbackAccessoryWidth: 200,
  defaultClearance: { top: 1_000, right: 0, bottom: 1_000, left: 0 },
  collisionTolerance: 10,
  ductMaxFillPercent: 40,
  wireDiameters: [
    { crossSection: 250, diameter: 160 },
    { crossSection: 340, diameter: 180 },
    { crossSection: 500, diameter: 230 },
    { crossSection: 750, diameter: 250 },
    { crossSection: 1_000, diameter: 270 },
    { crossSection: 1_500, diameter: 320 },
    { crossSection: 2_500, diameter: 380 },
    { crossSection: 4_000, diameter: 440 },
    { crossSection: 6_000, diameter: 500 },
    { crossSection: 10_000, diameter: 650 },
    { crossSection: 16_000, diameter: 760 },
    { crossSection: 25_000, diameter: 950 },
    { crossSection: 35_000, diameter: 1_100 },
  ],
  lengthEndAllowance: 10_000,
  lengthTransitionAllowance: 50_000,
  lengthReservePercent: 10,
  potentialWiring: 'chain',
};

// ---------------------------------------------------------------------------
// Befehle (core `commands/cabinet.ts`)
// ---------------------------------------------------------------------------

export type NewCabinetSurfaceInput = Omit<
  CabinetSurface,
  'id' | 'cabinetId' | 'sortIndex' | 'wireTransition'
> & {
  /** Fehlt = Mitte der linken Kante. */
  readonly wireTransition?: Point | undefined;
};

/**
 * Ziel beim Platzieren. `rail` ohne `offset`: erste ausreichend große Lücke von links (`FindRailGap`), sonst
 * hinter dem letzten Bauteil.
 */
export type CabinetPlacementTarget =
  | {
      readonly type: 'rail';
      readonly railId: EntityId;
      readonly offset?: Coord | undefined;
      readonly axisOffset?: Coord | undefined;
    }
  | {
      readonly type: 'surface';
      readonly surfaceId: EntityId;
      readonly position: Point;
      readonly rotation?: SymbolRotation | undefined;
    }
  | { readonly type: 'notMounted' };

/** Teil des Schrankaufbaus (Auswahl, Befunde, Löschen). */
export type CabinetPartRef =
  | { readonly type: 'rail'; readonly id: EntityId }
  | { readonly type: 'duct'; readonly id: EntityId }
  | { readonly type: 'placement'; readonly id: EntityId };

/**
 * Jeder Befehl erzeugt EIN ChangeSet. Fehler → `INVALID_DOCUMENT_CHANGE` mit `params.reason`
 * (i18n `commandErrors.cabinet.<reason>`), z. B. `nameInUse`, `locationInUse`, `deviceIsCable`,
 * `alreadyPlaced`, `invalidExtent`. Kollisionen lehnt kein Befehl ab, sie sind Befunde (ADR 0048).
 */
export interface CabinetCommandFactories {
  createCabinet(input: {
    readonly cabinet: Omit<Cabinet, 'id'>;
    readonly surfaces: readonly NewCabinetSurfaceInput[];
  }): Command;
  updateCabinet(id: EntityId, patch: Partial<Omit<Cabinet, 'id'>>): Command;
  /** Löscht Flächen, Schienen, Kanäle, Platzierungen und Ansichten; Betriebsmittel und Seiten bleiben. */
  deleteCabinet(id: EntityId): Command;
  addSurface(cabinetId: EntityId, input: NewCabinetSurfaceInput): Command;
  updateSurface(
    id: EntityId,
    patch: Partial<Omit<CabinetSurface, 'id' | 'cabinetId' | 'sortIndex'>>,
  ): Command;
  /** Löscht auch Schienen, Kanäle, Platzierungen und Ansichten der Fläche. */
  deleteSurface(id: EntityId): Command;
  /** `name` fehlt: nächster freier Name `TS<n>` bzw. `KK<n>`. */
  addRail(input: Omit<CabinetRail, 'id' | 'name'> & { readonly name?: string }): Command;
  updateRail(id: EntityId, patch: Partial<Omit<CabinetRail, 'id' | 'surfaceId'>>): Command;
  addDuct(input: Omit<CabinetDuct, 'id' | 'name'> & { readonly name?: string }): Command;
  updateDuct(id: EntityId, patch: Partial<Omit<CabinetDuct, 'id' | 'surfaceId'>>): Command;
  /**
   * Betriebsmittel platzieren bzw. umsetzen. Mehrere auf eine Schiene: in gegebener Reihenfolge lückenlos
   * aneinander; auf eine Fläche: waagerecht nebeneinander mit den Mindestabständen.
   */
  placeDevices(deviceIds: readonly EntityId[], target: CabinetPlacementTarget): Command;
  /** Baugruppen einer Station und eines Racks in Steckplatzreihenfolge auf eine Schiene setzen. */
  placePlcRack(input: {
    readonly stationId: EntityId;
    readonly rack: number;
    readonly railId: EntityId;
    readonly offset?: Coord | undefined;
  }): Command;
  updatePlacements(
    ids: readonly EntityId[],
    patch: { readonly clearance?: CabinetClearance | null | undefined },
  ): Command;
  /** Bauteile auf Schienen gehen nur längs mit; bewegte Schienen nehmen ihre Bauteile mit. */
  moveParts(refs: readonly CabinetPartRef[], delta: Point): Command;
  /** Schiene löschen entfernt die Platzierungen darauf (Betriebsmittel sind danach nicht platziert). */
  removeParts(refs: readonly CabinetPartRef[]): Command;
  /**
   * Seite der Art `cabinetLayout` mit je einer Ansicht, in Reihen angeordnet; `scale: 'auto'` = kleinster
   * passender Nenner, sonst Fehler `viewsDoNotFit`.
   */
  createLayoutPage(input: {
    readonly surfaceIds: readonly EntityId[];
    readonly functionNodeId: EntityId | null;
    readonly title: string;
    readonly format: PageFormatId;
    readonly orientation: PageOrientation;
    readonly scale: number | 'auto';
  }): Command;
  placeCabinetView(input: {
    readonly pageId: EntityId;
    readonly surfaceId: EntityId;
    readonly position: Point;
    readonly scale: number;
    readonly dimensions?: readonly CabinetDimensionSet[] | undefined;
  }): Command;
  updateCabinetView(
    objectId: EntityId,
    patch: Partial<Pick<CabinetViewObject, 'position' | 'scale' | 'dimensions'>>,
  ): Command;
  setCabinetSettings(patch: Partial<CabinetSettings>): Command;
}

// ---------------------------------------------------------------------------
// Navigator
// ---------------------------------------------------------------------------

export type CabinetTreeNode =
  | {
      readonly type: 'cabinet';
      readonly cabinetId: EntityId;
      readonly label: string;
      readonly children: readonly CabinetTreeNode[];
    }
  | {
      readonly type: 'surface';
      readonly surfaceId: EntityId;
      readonly label: string;
      readonly children: readonly CabinetTreeNode[];
    }
  /** Betriebsmittel; unter dem Schrank direkt = noch nicht platziert. */
  | {
      readonly type: 'device';
      readonly deviceId: EntityId;
      readonly placementId: EntityId | null;
      readonly label: string;
    };

/** core `buildCabinetTree`. */
export type BuildCabinetTree = (state: DocumentState) => readonly CabinetTreeNode[];
