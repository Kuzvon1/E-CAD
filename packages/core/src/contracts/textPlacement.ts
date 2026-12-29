import type { Command, DocumentState } from './commands';
import type { CrossReferenceModel } from './crossReference';
import type { EntityId } from './document';
import type { Box, Point, Vec2 } from './geometry';
import type { TextMetricsProvider } from './query';

/**
 * Texte verschieben (M13, ADR 0084). Gespeichert wird wie bisher `textPlacements.<Schlüssel>.offset` bzw. `label.offset`,
 * in Seitenachsen gegenüber der Standardlage. Kein neues Feld.
 */
export const MovableTextKinds = [
  /** Textplatzhalter des Symbols (Kennzeichen, Funktionstext, Adresse, Klemmenname …), Schlüssel = Slot. */
  'slot',
  /** Querverweis am Symbol, Schlüssel nach `crossReferenceTextSlot`. */
  'crossReference',
  /** Kontaktspiegel als Ganzes. */
  'contactMirror',
  /** Leitungsnummer. */
  'wireLabel',
  /** Name am Potenzialverbinder oder an der Unterbrechungsstelle; der Querverweis dahinter wandert mit. */
  'connectorLabel',
] as const;
export type MovableTextKind = (typeof MovableTextKinds)[number];

/** Bezeichnet einen Text eindeutig. `key` nur bei `slot` und `crossReference`, sonst ''. */
export interface MovableTextRef {
  readonly objectId: EntityId;
  readonly kind: MovableTextKind;
  readonly key: string;
}

export interface MovableText extends MovableTextRef {
  /**
   * Umriss zum Anfassen: je Textzeile ein Rechteck, beim Kontaktspiegel dazu seine Linien. Lücken gehören nicht dazu,
   * damit eine Leitung unter dem Spiegel erreichbar bleibt.
   */
  readonly areas: readonly Box[];
  /** Hüllkörper über `areas`, für Rahmen und Vorschau. */
  readonly bounds: Box;
  readonly offset: Point;
  /**
   * Bezugspunkt der Hilfslinie: Symbol → Mitte der Symbolgrafik, Leitung → Mitte des beschrifteten Segments,
   * Verbinder → Anschlusspunkt. Ändert sich beim Ziehen nicht.
   */
  readonly anchor: Point;
}

/**
 * Sichtbare verschiebbare Texte eines Objekts. Leer für andere Objektarten, gesperrte oder unsichtbare Layer.
 * Anschlussbezeichnungen und feste Symboltexte gehören nie dazu. Nutzt dieselben Layoutfunktionen wie Bild und PDF.
 */
export type GetMovableTexts = (
  state: DocumentState,
  crossReferences: CrossReferenceModel | null,
  objectId: EntityId,
  metrics: TextMetricsProvider,
) => readonly MovableText[];

/**
 * Text unter `point` aus den vorgefilterten `candidateIds` (Zeichenreihenfolge, oberstes zuerst). Der Punkt muss in einer
 * Fläche aus `areas` liegen, `tolerance` gilt nur für die Linien des Spiegels.
 */
export type HitMovableText = (
  state: DocumentState,
  crossReferences: CrossReferenceModel | null,
  candidateIds: readonly EntityId[],
  point: Vec2,
  tolerance: number,
  metrics: TextMetricsProvider,
) => MovableText | null;

export const TextMoveGrid = {
  /** Fang beim Ziehen und ein Schritt der Pfeiltasten: 0,5 mm. Gerastet wird der Versatz, damit 0/0 erreichbar bleibt. */
  step: 50,
  /** Faktor mit `Umschalt`. */
  fastFactor: 5,
} as const;

export interface TextPlacementCommandFactories {
  /** Setzt den Versatz (gerundet); die Sichtbarkeit bleibt. `mergeKey` fasst Pfeiltasten zusammen. */
  moveText(ref: MovableTextRef, offset: Point, mergeKey?: string): Command;
  /**
   * Versatz auf 0/0. Ein sichtbarer Text verliert seinen Eintrag ganz, sodass das Objekt wieder dem nie verschobenen
   * gleicht. Ausgeblendete bleiben ausgeblendet.
   */
  resetTexts(refs: readonly MovableTextRef[]): Command;
  /** Wie `resetTexts` für alle Texte der Objekte, auch zurzeit unsichtbare. */
  resetAllTexts(objectIds: readonly EntityId[]): Command;
}
