import type { DocumentState } from './commands';
import type { EntityId, LineType, PageKind } from './document';
import type { Coord } from './geometry';
import type { RuleCode } from './ruleCheck';
import type { RepresentationKind } from './symbol';

/**
 * Fachrichtung einer Seite (M11): einpoliger Übersichtsplan, Fluidplan, Verfahrensfließbild.
 * Entscheidungen: docs/adr/0066-fachrichtung-der-seite.md, 0067-symbolbibliotheken-m11.md.
 *
 * Allein die SEITENART entscheidet, ob Linien, Anschlüsse und Symbole elektrisch ausgewertet werden. Linien sind auf
 * jeder Seite `WireObject`; nur auf elektrischen Seiten sind sie elektrische Leitungen.
 */
export const PageDisciplineKinds = ['electrical', 'singleLine', 'fluid', 'process'] as const;
export type PageDiscipline = (typeof PageDisciplineKinds)[number];

/** Neue Seitenarten, am Ende von `PageKinds`. */
export const DisciplinePageKinds = ['singleLine', 'fluid', 'process'] as const;
export type DisciplinePageKind = (typeof DisciplinePageKinds)[number];

/**
 * `overview` bleibt elektrisch: Linien auf solchen Seiten zählen in bestehenden Projekten zur Netzliste, eine
 * Umdeutung änderte sie unbemerkt.
 */
export const PageDisciplines: Readonly<Record<PageKind | DisciplinePageKind, PageDiscipline>> = {
  schematic: 'electrical',
  cover: 'electrical',
  overview: 'electrical',
  cabinetLayout: 'electrical',
  singleLine: 'singleLine',
  fluid: 'fluid',
  process: 'process',
};

/** Neue Darstellungsarten, am Ende von `RepresentationKinds`. */
export const DisciplineRepresentationKinds = ['fluid', 'process'] as const;
export type DisciplineRepresentationKind = (typeof DisciplineRepresentationKinds)[number];

/**
 * Welche Symbole auf welche Seite dürfen. Invariante in core beim Schreiben UND Laden: ältere Dateien können sie
 * nicht verletzen, weil es `fluid`, `process` und die neuen Seitenarten dort nicht gibt.
 *
 * Weitere Invarianten auf nicht elektrischen Seiten: kein `potentialConnector`, kein `cableDefinition`, kein
 * `stripAssignments`, kein `channelAssignments`, kein `cableCoreId`. Die Fachrichtung einer Seite ändert sich nur,
 * wenn sie am Ende des ChangeSets weder Symbole noch Leitungen, Knoten oder Verbinder trägt
 * (`params.reason` `pageDisciplineInUse`; Symbol am falschen Ort: `representationNotAllowed`; Objekt oder Zuordnung
 * am falschen Ort: `notOnThisPageKind`).
 */
export const AllowedRepresentations: Readonly<
  Record<PageDiscipline, readonly (RepresentationKind | DisciplineRepresentationKind)[]>
> = {
  electrical: ['multiLine', 'singleLine', 'overview'],
  singleLine: ['multiLine', 'singleLine', 'overview'],
  fluid: ['fluid', 'process'],
  process: ['process', 'fluid'],
};

/** core `rules/discipline.ts`: einzige Stelle für die Frage „elektrisch?“. Unbekannte Seite → `electrical`. */
export type GetPageDiscipline = (state: DocumentState, pageId: EntityId) => PageDiscipline;
/** Darstellungen eines Betriebsmittels auf elektrischen Seiten, Reihenfolge wie `getDeviceObjectIds`. */
export type GetElectricalObjectIds = (
  state: DocumentState,
  deviceId: EntityId,
) => readonly EntityId[];

/**
 * Regeln, die auf jeder Seite gelten. Alle übrigen sehen nur elektrische Seiten und elektrische Darstellungen.
 * `wire.openEnd` gilt nicht auf `singleLine` und ist auf `fluid` und `process` eine Warnung.
 * `continuation.unpaired` zählt gleiche Bezeichnungen je Fachrichtung.
 */
export const RulesOnEveryPage = [
  'wire.openEnd',
  'wire.crossesAnchor',
  'wire.overlap',
  'wire.notOrthogonal',
  'junction.crossWithoutDot',
  'connection.offGrid',
  'continuation.unpaired',
  'device.missingDesignation',
  'device.duplicateProductCode',
  'page.symbolOverlap',
  'page.objectOutsideSheet',
  'page.titleMissing',
  'page.translationMissing',
  'norm.textHeight',
  // Ein Gerät nur im Fluid- oder Übersichtsplan steht ebenso in der Stückliste.
  'article.deviceWithoutArticle',
  'article.accessoryMissing',
  'article.cableLengthMissing',
  'article.endPlateWithoutArticle',
  'article.unusedProjectArticle',
] as const satisfies readonly RuleCode[];

/**
 * Linienarten, die die Oberfläche auf nicht elektrischen Seiten anbietet. Gespeichert wird nur `WireObject.stroke`.
 * Gestalt nach verbreiteter Praxis; Leckleitungen sind in der Literatur gestrichelt oder gepunktet (unbelegt).
 */
export interface LinePreset {
  /** i18n `linePresets.<key>`. */
  readonly key: string;
  readonly discipline: PageDiscipline;
  readonly lineType: LineType;
  readonly width: Coord;
}
export const LinePresets: readonly LinePreset[] = [
  { key: 'singleLine.power', discipline: 'singleLine', lineType: 'solid', width: 50 },
  { key: 'singleLine.control', discipline: 'singleLine', lineType: 'dashed', width: 25 },
  { key: 'singleLine.bus', discipline: 'singleLine', lineType: 'dashDot', width: 35 },
  { key: 'fluid.working', discipline: 'fluid', lineType: 'solid', width: 35 },
  { key: 'fluid.pilot', discipline: 'fluid', lineType: 'dashed', width: 25 },
  { key: 'fluid.drain', discipline: 'fluid', lineType: 'dotted', width: 25 },
  { key: 'process.main', discipline: 'process', lineType: 'solid', width: 70 },
  { key: 'process.auxiliary', discipline: 'process', lineType: 'solid', width: 35 },
  { key: 'process.signal', discipline: 'process', lineType: 'dashed', width: 25 },
];

// ---------------------------------------------------------------------------
// Funktionsarten
// ---------------------------------------------------------------------------

/** Neue Gruppen, am Ende von `FunctionCategories`. */
export const DisciplineFunctionCategories = ['fluid', 'process', 'buildingAutomation'] as const;
export type DisciplineFunctionCategory = (typeof DisciplineFunctionCategories)[number];

/** Neue Funktionsarten, am Ende von `FunctionKinds`. Kennbuchstaben liefert rules/ als Vorschlag. */
export const DisciplineFunctionKinds = [
  // Fluidtechnik
  'fluidCylinder',
  'fluidMotor',
  'fluidPump',
  'fluidCompressor',
  'fluidDirectionalValve',
  'fluidPressureValve',
  'fluidFlowValve',
  'fluidCheckValve',
  'fluidShutoffValve',
  'fluidAccumulator',
  'fluidConditioner',
  'fluidGauge',
  /** Ohne Betriebsmittel: Druckquelle, Entlüftung, Tankanschluss. */
  'fluidPort',
  // Verfahrenstechnik
  'processVessel',
  'processHeatExchanger',
  'processMachine',
  'processValve',
  'processInstrument',
  // Gebäudeautomation
  'buildingBusSupply',
  'buildingBusCoupler',
  'buildingBusGateway',
  'buildingBusSensor',
  'buildingBusActuator',
] as const;
export type DisciplineFunctionKind = (typeof DisciplineFunctionKinds)[number];

/**
 * Mitgelieferte Bibliotheken ab M11. Einpolige Symbole kommen als Kategorie `singleLine` in die vorhandene
 * Bibliothek `ecad.iec60617`. Alle IDs sind für den Import gesperrt.
 */
export const DisciplineLibraryIds = {
  fluid: 'ecad.fluid',
  process: 'ecad.process',
  buildingAutomation: 'ecad.building',
} as const;

// ---------------------------------------------------------------------------
// Querverweise
// ---------------------------------------------------------------------------

/**
 * Rollen: Es bleibt bei höchstens einer Hauptdarstellung je Betriebsmittel. Platzieren, Zuordnen und Einfügen einer
 * Hauptfunktion auf einer elektrischen Seite übernehmen die Rolle `main`, wenn sie bisher auf einer nicht
 * elektrischen Seite liegt (alte wird `secondary`, gleiches ChangeSet).
 *
 * `DeviceCrossReference.main` und `.secondaries` enthalten nur elektrische Darstellungen, wenn es welche gibt; die
 * übrigen stehen in `others`. Eine Darstellung in `others` zeigt auf `main`, sonst auf die erste elektrische. Ohne
 * elektrische Darstellung gelten `main` und `secondaries` wie bisher, `others` fehlt. Kontaktspiegel und Texte an
 * elektrischen Symbolen ändern sich durch `others` nie; Navigator und Eigenschaftenfenster nennen sie.
 */
export interface DeviceCrossReferenceExtension<Representation> {
  readonly others?: readonly Representation[];
}
