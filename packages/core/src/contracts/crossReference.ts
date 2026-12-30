import type { ChangeSet } from './changes';
import type { DocumentState } from './commands';
import type { ContactKind } from './device';
import type { DeviceCrossReferenceExtension } from './disciplines';
import type { EntityId } from './document';
import type { ResolvedSymbolText } from './editing';
import type { Box, Coord, Point, Vec2 } from './geometry';
import type { TextMetricsProvider } from './query';
import type { SymbolDefinition, SymbolGraphic } from './symbol';

/**
 * Strompfade, Pfadnummern und Querverweise (M4). Entscheidungen:
 * - docs/adr/0025-pfadmodell-und-pfadnummern.md (Pfad = Spalte der Feldeinteilung des Rahmens)
 * - docs/adr/0026-querverweise-berechnung-und-darstellung.md (abgeleitet, Format `/5.3`, Migration 5)
 * - docs/adr/0027-kontaktspiegel.md (Darstellung unter dem Hauptsymbol)
 *
 * Grundsatz (CLAUDE.md): Querverweise werden aus dem Modell berechnet und NIE gespeichert. Gespeichert
 * werden nur Einstellungen (`ProjectSettings.crossReferences`, Migration 5) und optional die Spaltenzahl
 * der Feldeinteilung in der Rahmenvorlage (`FrameDefinition.zones.columnCount`, additiv, ohne Migration).
 *
 * Aufteilung:
 * - rules/ (standards-expert): Pfade einer Seite, Pfad an einer x-Position, Kontaktpole eines Symbols,
 *   Formatierung der Pfadreferenz. Reine Funktionen.
 * - core `src/crossReference/` (core-engine): Modell, inkrementelle Engine, Layout (eine Stelle für
 *   Zeichnen, Hüllkörper und Hit-Test), Hit-Test.
 * - render: zeichnet `CrossReferenceLayout` auf dem Layer `crossReferences`.
 * - desktop: Engine im DocumentAdapter neben der ConnectivityEngine, Navigation per Doppelklick/Menü.
 */

// ---------------------------------------------------------------------------
// Pfadmodell (ADR 0025)
// ---------------------------------------------------------------------------

/** Ein Strompfad einer Seite = eine Spalte der Feldeinteilung (x-Bereich auf der Seite). */
export interface PathColumn {
  /** 0-basierter Index von links. */
  readonly index: number;
  /** Beschriftung wie am Rahmen, z. B. `'1'`, `'2'` … */
  readonly label: string;
  readonly start: Coord;
  readonly end: Coord;
  readonly center: Coord;
}

/**
 * Pfadeinteilung einer Seite. `columns` leer, wenn die Seite keine Vorlage, keine Feldeinteilung oder
 * einen unbrauchbaren Rahmen hat; Querverweise nennen dann nur die Seite (`/5`).
 */
export interface PagePathLayout {
  readonly pageId: EntityId;
  readonly columns: readonly PathColumn[];
}

/**
 * rules/: Pfadeinteilung einer Seite aus der Rahmenvorlage (`computeFrameLayout`, Spalten der
 * Feldeinteilung inkl. `zones.columnCount`). Unbekannte Seite → `columns: []`.
 */
export type ComputePagePaths = (
  state: Pick<DocumentState, 'pages' | 'titleBlockTemplates'>,
  pageId: EntityId,
) => PagePathLayout;

/**
 * rules/: Pfad an einer x-Position (Seitenkoordinate). Links vom ersten Pfad → erster, rechts vom
 * letzten → letzter (Objekte im Rand gehören zum nächsten Pfad). Grenze gehört zum rechten Pfad
 * (`start <= x < end`). `null` nur bei leerer Einteilung. Dieselbe Funktion liefert den Platzhalter
 * `{column}` der Leitungsnummer (ADR 0021/0025).
 */
export type GetPathAt = (layout: PagePathLayout, x: Coord) => PathColumn | null;

/**
 * Bezugspunkt eines Objekts für seinen Pfad (core, ADR 0025):
 * - Symbolinstanz: `position` (Einfügepunkt; bei Bibliothekssymbolen der erste Anschluss auf der
 *   Strompfadachse)
 * - Potenzialverbinder, Unterbrechungsstelle: `position` (Anschlusspunkt)
 * Andere Objektarten haben keinen Pfad.
 */
export type GetObjectReferencePoint = (state: DocumentState, objectId: EntityId) => Point | null;

/** Ort eines Objekts für Querverweise (abgeleitet). */
export interface ReferenceLocation {
  readonly objectId: EntityId;
  readonly pageId: EntityId;
  /** Pfad am Bezugspunkt oder `null` (Seite ohne Pfadeinteilung). */
  readonly path: PathColumn | null;
  /** Position der Seite in der Seitenbaum-Reihenfolge (`getOrderedPages`), 0-basiert. */
  readonly pageIndex: number;
  /** Bezugspunkt (für die Sortierung innerhalb eines Pfads: y, dann x, dann objectId). */
  readonly point: Point;
}

/**
 * rules/: Text der Pfadreferenz von `from` (Seite, auf der der Text steht) nach `to`.
 * Form `<Struktur>/<Seitennummer>.<Pfad>`; die Struktur folgt der Regel `differing` (ADR 0016): nur
 * Aspekte (=, +), die von der Struktur der Seite `from` abweichen, in der Schreibweise
 * `settings.designationStyle`. Beispiele: gleiche Struktur `/5.3`; andere Funktion `=A2/5.3`; Seite ohne
 * Pfadeinteilung `/5`. Auch auf derselben Seite wird die Seite genannt (`/3.2`), damit der Text beim
 * Kopieren eindeutig bleibt.
 */
export type FormatPathReference = (
  state: Pick<DocumentState, 'pages' | 'structureNodes' | 'settings'>,
  to: { readonly pageId: EntityId; readonly path: PathColumn | null },
  fromPageId: EntityId,
) => string;

// ---------------------------------------------------------------------------
// Kontaktpole (rules/, ADR 0026/0027)
// ---------------------------------------------------------------------------

/** Hauptstrom- oder Steuerstrom-(Hilfs-)Kontakt. */
export const ContactCircuits = ['main', 'auxiliary'] as const;
export type ContactCircuit = (typeof ContactCircuits)[number];

/**
 * Ein Pol eines Schaltglieds. Ein 3-poliger Hauptkontakt hat drei Pole `NO`; ein Wechsler einen Pol `CO`.
 * `connectionIds`: `NO`/`NC` → `[oben, unten]`; `CO` → `[gemeinsam, Schließerseite, Öffnerseite]`.
 */
export interface ContactPole {
  readonly kind: ContactKind;
  readonly circuit: ContactCircuit;
  readonly connectionIds: readonly string[];
}

/**
 * rules/: Pole eines Symbols. Leer für Symbole ohne Kontaktart (`resolveContactKind` = `null`).
 * Grundlage: `resolveContactKind` und `resolvePotentialPaths` (ein Paar = ein Pol bei NO/NC; beim
 * Wechsler die beiden Paare mit gemeinsamem Anschluss = ein Pol). `circuit` aus der Funktion (z. B.
 * `powerContactNO` → `main`, Hilfskontakte → `auxiliary`; Tabelle beim standards-expert).
 * Reihenfolge: nach x des ersten Anschlusses (lokal), dann Anschluss-ID. Deterministisch.
 */
export type ResolveContactPoles = (definition: SymbolDefinition) => readonly ContactPole[];

/** Pol mit aufgelösten Anschlussbezeichnungen der Instanz (Überschreibung, sonst `defaultName`). */
export interface ResolvedContactPole extends ContactPole {
  readonly connectionNames: readonly string[];
}

// ---------------------------------------------------------------------------
// Querverweismodell (core, abgeleitet)
// ---------------------------------------------------------------------------

/** Darstellung eines Betriebsmittels (Symbolinstanz) mit Ort und Polen. */
export interface RepresentationReference {
  readonly location: ReferenceLocation;
  readonly role: 'main' | 'secondary';
  /** Leer bei Darstellungen ohne Kontaktart (z. B. Leuchte eines Leuchtdrucktasters). */
  readonly poles: readonly ResolvedContactPole[];
}

/** Querverweise eines Betriebsmittels (nur Betriebsmittel mit ≥ 1 Darstellung). */
export interface DeviceCrossReference extends DeviceCrossReferenceExtension<RepresentationReference> {
  readonly deviceId: EntityId;
  /** Hauptdarstellung (Spule, Motorschutzschalter …) oder `null`. */
  readonly main: RepresentationReference | null;
  /** Weitere Darstellungen, sortiert nach `pageIndex`, Pfadindex, y, x, objectId. */
  readonly secondaries: readonly RepresentationReference[];
}

/** Ziel eines Querverweises, fertig formatiert relativ zur Seite des Quellobjekts. */
export interface CrossReferenceTarget {
  readonly objectId: EntityId;
  readonly pageId: EntityId;
  /** z. B. `/5.3`, `=A2/5.3`, `/5` (`FormatPathReference`). */
  readonly text: string;
}

/**
 * Eintrag im Kontaktspiegel. Ein Wechsler-Pol erscheint zweimal: als Schließer (gemeinsam + Schließerseite)
 * in `no` und als Öffner (gemeinsam + Öffnerseite) in `nc`, beide mit `changeover: true` und demselben Ziel.
 */
export interface ContactMirrorEntry {
  readonly kind: 'NO' | 'NC';
  readonly circuit: ContactCircuit;
  readonly changeover: boolean;
  /** Zwei Anschlussbezeichnungen, z. B. `['13', '14']`; leer, wenn `contactMirrorConnectionNames` aus. */
  readonly connectionNames: readonly string[];
  readonly target: CrossReferenceTarget;
}

/**
 * Kontaktspiegel unter dem Hauptsymbol (ADR 0027). Spalten Schließer | Öffner, Hauptkontakte als eigener
 * Block oben in der Schließer- bzw. Öffnerspalte. Je Spalte sortiert wie `secondaries`, innerhalb einer
 * Darstellung nach Polreihenfolge.
 */
export interface ContactMirror {
  readonly main: {
    readonly no: readonly ContactMirrorEntry[];
    readonly nc: readonly ContactMirrorEntry[];
  };
  readonly auxiliary: {
    readonly no: readonly ContactMirrorEntry[];
    readonly nc: readonly ContactMirrorEntry[];
  };
  /**
   * M14 (ADR 0091): nicht gezeichnete Kontakte der zugeordneten Artikel, je Spalte hinter den gezeichneten. Fehlt, wenn
   * die Projekteinstellung aus ist oder nichts frei ist.
   */
  readonly free?: readonly FreeContactMirrorEntry[] | undefined;
}

/** Freier Kontakt im Spiegel: ohne Ziel, deshalb ohne Klickbereich. Ein Wechsler ergibt zwei Einträge. */
export interface FreeContactMirrorEntry {
  readonly kind: 'NO' | 'NC';
  readonly circuit: ContactCircuit;
  readonly changeover: boolean;
  /** Immer gefüllt, auch bei `contactMirrorConnectionNames` aus. */
  readonly connectionNames: readonly string[];
}

/** Rolle eines Objekts in Bezug auf Querverweise. */
export const CrossReferenceSourceKinds = [
  'deviceMain',
  'deviceSecondary',
  'continuation',
  'potentialConnector',
] as const;
export type CrossReferenceSourceKind = (typeof CrossReferenceSourceKinds)[number];

/**
 * Was an einem Objekt angezeigt wird (nach Einstellungen gefiltert).
 * - `deviceMain`: `targets` = alle Darstellungen außer der eigenen (Modus `list`) bzw. die ohne Pole
 *   (Modus `table`; die Kontakte stehen dann im `contactMirror`); bei Modus `off` leer.
 * - `deviceSecondary`: `targets` = [Hauptdarstellung] (wenn vorhanden und `showMainOnSecondary`).
 * - `continuation`: alle anderen Unterbrechungsstellen gleicher Bezeichnung (Modus `all`).
 * - `potentialConnector`: vorheriger und nächster Verbinder derselben Potenzialdefinition in
 *   Seitenbaum-Reihenfolge (Modus `adjacent`).
 * `overflow`: Anzahl weggelassener Ziele über `maxTargetsPerText` (Anzeige „…“), 0 sonst.
 */
export interface ObjectCrossReferences {
  readonly objectId: EntityId;
  readonly kind: CrossReferenceSourceKind;
  readonly targets: readonly CrossReferenceTarget[];
  readonly overflow: number;
  readonly contactMirror: ContactMirror | null;
}

/** Vollständiges Querverweismodell eines Zustands. Gleiche Eingabe → gleiches Ergebnis. */
export interface CrossReferenceModel {
  readonly pathLayouts: ReadonlyMap<EntityId, PagePathLayout>;
  readonly devices: ReadonlyMap<EntityId, DeviceCrossReference>;
  /** Unterbrechungsstellen je Bezeichnung (alle, auch einzelne), sortiert wie `secondaries`. */
  readonly continuations: ReadonlyMap<string, readonly ReferenceLocation[]>;
  /** Potenzialverbinder je Potenzialdefinition, sortiert wie `secondaries`. */
  readonly potentialConnectors: ReadonlyMap<EntityId, readonly ReferenceLocation[]>;
  /** Ort eines Objekts (Symbolinstanz, Verbinder) oder `undefined`. */
  getLocation(objectId: EntityId): ReferenceLocation | undefined;
  /** Anzeige eines Objekts oder `null` (nichts anzuzeigen bzw. Objektart ohne Querverweis). */
  getObjectReferences(objectId: EntityId): ObjectCrossReferences | null;
}

/** core: vollständige Berechnung (Referenz für die Engine, Property-Test). */
export type ComputeCrossReferences = (state: DocumentState) => CrossReferenceModel;

/**
 * Ergebnis eines Engine-Updates: Objekte, deren Anzeige (`ObjectCrossReferences` inkl. Texte) sich
 * geändert hat, auch auf anderen Seiten (z. B. Spule auf Seite 3, wenn ein Kontakt auf Seite 5 verschoben
 * wird). `all: true` (z. B. nach Reset, Seitennummer/Struktur/Vorlage/Einstellungen geändert): Aufrufer baut
 * alle Querverweis-Items neu; `changedObjectIds` ist dann leer.
 */
export interface CrossReferenceUpdate {
  readonly all: boolean;
  readonly changedObjectIds: ReadonlySet<EntityId>;
}

/**
 * Inkrementelle Engine (core `createCrossReferenceEngine`). Betroffen von einer Änderung sind nur
 * Betriebsmittel, deren Darstellungen im ChangeSet vorkommen (auch vorher/nachher bei Neuzuordnung),
 * Bezeichnungen geänderter Unterbrechungsstellen und Potenzialdefinitionen geänderter Verbinder.
 * Seiten, Strukturknoten, Vorlagen, Projektsymbole und Einstellungen → `all`.
 * `get()` MUSS gleich `computeCrossReferences(state)` sein (Property-Test).
 */
export interface CrossReferenceEngine {
  update(state: DocumentState, delta: ChangeSet | null): CrossReferenceUpdate;
  get(): CrossReferenceModel;
}

export type CrossReferenceEngineFactory = (state: DocumentState) => CrossReferenceEngine;

// ---------------------------------------------------------------------------
// Layout und Hit-Test (core, eine Stelle für Zeichnen, Hüllkörper, Navigation)
// ---------------------------------------------------------------------------

/**
 * Reservierte Schlüssel in `SymbolInstanceObject.textPlacements` (Verschieben/Ausblenden je Instanz ohne
 * Formatänderung, ADR 0026/0027). Hat das Symbol einen Textplatzhalter mit Quelle `crossReference`, gilt
 * dessen Schlüssel statt `text` (Bibliothekssymbole verwenden den Schlüssel `crossReference`).
 * Commands (Eigenschaften, Zwischenablage, Projektsymbole aktualisieren) behalten diese Schlüssel, auch
 * wenn das Symbol keinen gleichnamigen Platzhalter hat.
 */
export const CrossReferencePlacementKeys = {
  text: 'crossReference',
  contactMirror: 'contactMirror',
} as const;

/** Maße der Querverweis-Darstellung (1/100 mm). Festlegung ADR 0026/0027, Feinschliff standards-expert. */
export const CrossReferenceLayoutConstants = {
  /** Texthöhe von Querverweisen und Kontaktspiegel. */
  textHeight: 200,
  /** Zeilenabstand mehrzeiliger Querverweise und Kontaktspiegel. */
  lineSpacing: 300,
  /** Abstand des Kontaktspiegels unter dem Hüllkörper der Symbolgrafik. */
  mirrorGap: 400,
  /** Breite einer Spalte des Kontaktspiegels (Bezeichnungen + Pfadreferenz). */
  mirrorColumnWidth: 1_400,
  /** Linienbreite der Kontaktspiegel-Linien. */
  mirrorLineWidth: 18,
  /** Abstand des Querverweistexts vom Symbol (Standardlage ohne Platzhalter). */
  textGap: 200,
} as const;

/** Klickbarer Bereich eines Ziels (Navigation). */
export interface CrossReferenceHitRegion {
  readonly box: Box;
  readonly target: CrossReferenceTarget;
}

/**
 * Ergebnis von core `layoutCrossReferences`. Texte tragen `layer: 'instance'` als Platzhalter; render zeichnet
 * das ganze Layout auf dem mitgelieferten Layer `crossReferences` (ein `DisplayItem` je Objekt,
 * `source.objectId` = Quellobjekt). Die Hüllkörper des Quellobjekts in PageQueries bleiben UNABHÄNGIG
 * davon (sonst änderte eine Änderung auf Seite 5 den R-Baum von Seite 3).
 */
export interface CrossReferenceLayout {
  readonly objectId: EntityId;
  readonly texts: readonly ResolvedSymbolText[];
  /** Linien des Kontaktspiegels (Seitenkoordinaten, ganzzahlig). */
  readonly graphics: readonly SymbolGraphic[];
  readonly hitRegions: readonly CrossReferenceHitRegion[];
  readonly bounds: Box;
}

/**
 * core: Layout der Querverweise eines Objekts oder `null` (nichts anzuzeigen, Platzierung `visible: false`,
 * Layer `crossReferences` spielt hier keine Rolle – Sichtbarkeit prüft render). Lage:
 * - Textplatzhalter `crossReference` des Symbols, sonst Standardlage (rechts neben dem Hüllkörper der
 *   Symbolgrafik in Höhe des Einfügepunkts, bei waagerecht gedrehten Symbolen darunter), plus Offset aus
 *   `textPlacements`. Mehrere Ziele untereinander (`lineSpacing`), „…“ bei `overflow`.
 * - Kontaktspiegel: Mittellinie auf der Achse des Einfügepunkts, `mirrorGap` unter der Symbolgrafik
 *   (ADR 0027), plus Offset aus `textPlacements.contactMirror`.
 * - Verbinder: neben der Beschriftung in Pfeilrichtung.
 */
export type LayoutCrossReferences = (
  state: DocumentState,
  model: CrossReferenceModel,
  objectId: EntityId,
  metrics: TextMetricsProvider,
) => CrossReferenceLayout | null;

/**
 * core: Ziel unter einem Punkt auf einer Seite (Doppelklick-Navigation). Berücksichtigt nur Objekte auf
 * sichtbaren Layern, deren Layer `crossReferences` sichtbar ist. Bei Überlappung gewinnt das zuletzt
 * gezeichnete Objekt. `tolerance` in 1/100 mm.
 */
export type HitTestCrossReference = (
  state: DocumentState,
  model: CrossReferenceModel,
  pageId: EntityId,
  point: Vec2,
  tolerance: number,
  metrics: TextMetricsProvider,
) => CrossReferenceTarget | null;

// ---------------------------------------------------------------------------
// Einstellungen (nach Integration: `ProjectSettings.crossReferences`, Migration 5 trägt Standard ein)
// ---------------------------------------------------------------------------

/** `table`: Kontaktspiegel unter der Spule; `list`: Zielliste als Text; `off`: nichts an der Spule. */
export const ContactMirrorModes = ['table', 'list', 'off'] as const;
export type ContactMirrorMode = (typeof ContactMirrorModes)[number];

export const ContinuationReferenceModes = ['all', 'off'] as const;
export type ContinuationReferenceMode = (typeof ContinuationReferenceModes)[number];

export const PotentialConnectorReferenceModes = ['adjacent', 'off'] as const;
export type PotentialConnectorReferenceMode = (typeof PotentialConnectorReferenceModes)[number];

export interface CrossReferenceSettings {
  readonly contactMirror: ContactMirrorMode;
  /** Anschlussbezeichnungen im Kontaktspiegel zeigen (`13 14 /5.3`). */
  readonly contactMirrorConnectionNames: boolean;
  /** M14 (ADR 0091): freie Kontakte der zugeordneten Artikel in der Darstellung „Tabelle“ zeigen. */
  readonly contactMirrorFreeContacts: boolean;
  /** Kontakte und andere Nebendarstellungen zeigen den Ort der Hauptdarstellung. */
  readonly showMainOnSecondary: boolean;
  readonly continuations: ContinuationReferenceMode;
  readonly potentialConnectors: PotentialConnectorReferenceMode;
  /** Höchstzahl Ziele je Text (1..20); weitere werden als „…“ angedeutet. */
  readonly maxTargetsPerText: number;
}

export const DefaultCrossReferenceSettings: CrossReferenceSettings = {
  contactMirror: 'table',
  contactMirrorConnectionNames: true,
  contactMirrorFreeContacts: false,
  showMainOnSecondary: true,
  continuations: 'all',
  potentialConnectors: 'adjacent',
  maxTargetsPerText: 4,
};

export const CrossReferenceLimits = {
  maxTargetsPerTextMin: 1,
  maxTargetsPerTextMax: 20,
  /** Spaltenzahl der Feldeinteilung, wenn in der Vorlage ausdrücklich gesetzt (`zones.columnCount`). */
  columnCountMin: 1,
  columnCountMax: 100,
} as const;

// ---------------------------------------------------------------------------
// Leistung
// ---------------------------------------------------------------------------

export const CrossReferencePerformanceBudget = {
  /** `computeCrossReferences` für 100 Seiten × 50 Symbole (20 % Spulen mit je 4 Kontakten), Median. */
  fullComputeMs: 60,
  /** `engine.update` + `get()` nach Verschieben eines Kontakts, Median. */
  incrementalMs: 2,
} as const;
