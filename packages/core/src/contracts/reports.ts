import type { ReportCellTarget, ReportPageLink } from './pdfLinks';
import { ArticleReportColumnKeys, ArticleReportRowKinds } from './articleModel';
import { ArticleReportKinds } from './bom';
import { CabinetReportColumnKeys } from './cabinetModel';
import { CabinetReportKinds } from './cabinetReports';
import { PlcReportColumnKeys } from './plcModel';
import { PlcReportKinds } from './plcReports';
import { RevisionReportColumnKeys } from './qualityModel';
import { RevisionReportKinds, type RevisionComparisonModel } from './revision';
import type { StripAccessoryKind, StripEntryKind, StripKind } from './terminals';
import type { CableCoreRole } from './cables';
import type { DocumentState } from './commands';
import type { ConnectivityModel } from './connectivity';
import type { DerivedConnectionKind, DerivedConnectionModel } from './connections';
import type { DeviceDesignationFormatter } from './device';
import type {
  Color,
  EntityId,
  PageFormatId,
  PageOrientation,
  TextHAlign,
  TextVAlign,
} from './document';
import type { Coord } from './geometry';
import type { Language, ProjectInfo } from './project';
import type { TextMetricsProvider } from './query';
import type { PageDisplayList } from './render';
import type { ProjectPageNumbering } from './reportTemplates';
import type { CrossSection, WireColor } from './wiring';

/**
 * Berichte (M5: Klemmenplan, Kabelplan, Verbindungsliste). Entscheidung:
 * docs/adr/0032-berichtsmodell-und-berichtsseiten.md, Export: docs/adr/0033-export-pdf-und-csv.md.
 *
 * Pipeline (alles rein und deterministisch, nichts davon wird gespeichert):
 *   DocumentState + ConnectivityModel + DerivedConnectionModel
 *     → Berichtsmodell (`TerminalPlanModel` | `CablePlanModel` | `ConnectionListModel`, sprachneutral, typisiert)
 *     → `ReportTable` (formatierte Zellen in Berichtssprache; Grundlage für CSV und Seiten)
 *     → `ReportPageLayout[]` (Seitenmodell: Tabellenlinien und Texte in Seitenkoordinaten)
 *     → render `buildReportPageDisplayList` (Rahmen/Schriftfeld + Inhalt → `PageDisplayList`)
 *     → Canvas (Vorschau) | SVG (Golden) | PDF (io).
 *   CSV: `ReportTable` → `reportTableToCsv` (reports) → `CsvTable` → io `serializeCsv`.
 *
 * Berichte sind in M5 abgeleitete Ansichten auf Anforderung (Berichtsfenster, Export), KEINE Seiten im
 * Seitenbaum; M6 hängt dasselbe Seitenmodell als Berichtsseiten ein (ADR 0032).
 * Texte der Berichte (Spaltenköpfe, Titel, Warnungen) liefert packages/reports selbst für de/en
 * (`ReportTextCatalog`), damit Golden-Tests ohne die App laufen.
 */

export const ReportKinds = [
  'terminalPlan',
  'cablePlan',
  'connectionList',
  ...ArticleReportKinds,
  ...PlcReportKinds,
  ...CabinetReportKinds,
  ...RevisionReportKinds,
] as const;
export type ReportKind = (typeof ReportKinds)[number];

/** Warnzeile: Leere/fehlerhafte Daten erscheinen sichtbar im Bericht, nie als stille Lücke. */
export interface ReportWarning {
  /** Schlüssel im `ReportTextCatalog`, z. B. `warnings.coreConflict`. */
  readonly messageKey: string;
  readonly params: Readonly<Record<string, string | number>>;
}

// ---------------------------------------------------------------------------
// Berichtsmodelle (sprachneutral; Kennzeichen bereits als Text)
// ---------------------------------------------------------------------------

/**
 * Ziel an einer Klemmenseite. `text`: Anschlussreferenz des Ziels (`-K1:13`, `+M1-M1:U1`, Klemme `-X2:1`)
 * mit Kennzeichen-Modus `differing` relativ zur Struktur der Leiste bzw. des Kabels; Potenzialverbinder →
 * Potenzialname; offenes Ende → ''.
 */
export interface ReportTarget {
  readonly text: string;
  /** Kennzeichen des Kabels (`-W1`, Modus `differing`) oder `null`. */
  readonly cable: string | null;
  /** Aderbezeichnung oder `null`. */
  readonly core: string | null;
  /** Leitungsnummer ('' = keine). */
  readonly connectionNumber: string;
  /** Pfadreferenz des Ziels (`/2.4`, relativ zur Struktur der Leiste/des Kabels), '' ohne Darstellung. */
  readonly pathReference: string;
}

export interface TerminalPlanRow {
  /** 1-basierte Position in der Leiste (Zubehör zählt mit). */
  readonly position: number;
  readonly entryId: EntityId;
  readonly kind: StripEntryKind;
  /** Klemmen-/Pinbezeichnung; '' bei Zubehör. */
  readonly name: string;
  /** Ebene 1..n bei Klemmen/Pins, `null` bei Zubehör. Eine Zeile je (Klemme, Ebene). */
  readonly level: number | null;
  /** Name des Klemmentyps ('' ohne Typ); bei Zubehör ''. */
  readonly typeName: string;
  readonly accessory: StripAccessoryKind | null;
  /** Freitext (Beschreibung der Klemme bzw. Zubehör-Beschriftung). */
  readonly label: string;
  /** Ziele nach Seite (ADR 0030), je Seite natürlich nach `text` sortiert. */
  readonly external: readonly ReportTarget[];
  readonly internal: readonly ReportTarget[];
  /**
   * Brückenkennung in der Leiste je Ebene, z. B. `B1` (Brücken je Leiste in Reihenfolge ihrer ersten Klemme
   * nummeriert), `null` ohne Brücke.
   */
  readonly bridge: string | null;
  /** Pfadreferenz der ersten Darstellung (`/1.3`), '' ohne Darstellung (Reserve). */
  readonly pathReference: string;
  /** M15 (optional): Objekt, das `pathReference` nennt, nur mit `ReportBuildContext.links`. */
  readonly pathObjectId?: EntityId | undefined;
}

export interface TerminalPlanStrip {
  readonly stripId: EntityId;
  readonly deviceId: EntityId;
  /** Strukturknoten (Funktion/Ort) für das Schriftfeld der Berichtsseite (optional, M5 T9b). */
  readonly functionNodeId?: EntityId | null;
  readonly locationNodeId?: EntityId | null;
  readonly kind: StripKind;
  /** Kennzeichen vollständig (`=A1+S1-X1`). */
  readonly designation: string;
  readonly description: string;
  readonly rows: readonly TerminalPlanRow[];
  readonly warnings: readonly ReportWarning[];
}

/** Klemmenplan: alle Leisten (Klemmenleisten und Steckverbinder) nach Kennzeichen natürlich sortiert. */
export interface TerminalPlanModel {
  readonly kind: 'terminalPlan';
  readonly strips: readonly TerminalPlanStrip[];
}

export interface CablePlanRow {
  readonly position: number;
  readonly coreId: EntityId;
  readonly designation: string;
  readonly color: WireColor | null;
  readonly crossSection: CrossSection | null;
  readonly role: CableCoreRole;
  /** Ziele der Seite A bzw. B (ADR 0030, Kabelseiten); mehrere Verbindungen einer Ader → mehrere Ziele. */
  readonly sideA: readonly ReportTarget[];
  readonly sideB: readonly ReportTarget[];
  /** Ader ohne Verbindung. */
  readonly reserve: boolean;
}

export interface CablePlanCable {
  readonly cableId: EntityId;
  readonly deviceId: EntityId;
  /** Strukturknoten (Funktion/Ort) für das Schriftfeld der Berichtsseite (optional, M5 T9b). */
  readonly functionNodeId?: EntityId | null;
  readonly locationNodeId?: EntityId | null;
  readonly designation: string;
  readonly description: string;
  readonly typeName: string;
  readonly length: number | null;
  /** Ort (+) der Seite A bzw. B als Kennzeichen (`+S1`), '' wenn nicht bestimmbar. */
  readonly locationA: string;
  readonly locationB: string;
  readonly rows: readonly CablePlanRow[];
  readonly warnings: readonly ReportWarning[];
}

/** Kabelplan: alle Kabel nach Kennzeichen natürlich sortiert, Adern in Kabelreihenfolge. */
export interface CablePlanModel {
  readonly kind: 'cablePlan';
  readonly cables: readonly CablePlanCable[];
}

export interface ConnectionListRow {
  readonly position: number;
  readonly kind: DerivedConnectionKind;
  /** Anschlussreferenzen „von“/„nach“ (Kennzeichen `differing` relativ zur Struktur der Seite der Verbindung). */
  readonly from: string;
  readonly to: string;
  readonly fromPath: string;
  readonly toPath: string;
  /** M15 (optional): Objekte, die `fromPath`/`toPath` nennen, nur mit `ReportBuildContext.links`. */
  readonly fromObjectId?: EntityId | undefined;
  readonly toObjectId?: EntityId | undefined;
  readonly number: string;
  readonly color: WireColor | null;
  readonly crossSection: CrossSection | null;
  readonly cable: string | null;
  readonly core: string | null;
}

/** Verbindungsliste in der Reihenfolge von `DerivedConnectionModel.connections`. */
export interface ConnectionListModel {
  readonly kind: 'connectionList';
  readonly rows: readonly ConnectionListRow[];
  readonly warnings: readonly ReportWarning[];
}

export type ReportModel = TerminalPlanModel | CablePlanModel | ConnectionListModel;

/**
 * M10: Vergleichsmodell für den Bericht `revisionComparison`. `RevisionChange.pageIds` nennt auch Seiten,
 * die nicht in der Seitenliste stehen; ihre Kennzeichnung liefert darum der Aufbau mit.
 */
export interface RevisionComparisonReportModel extends RevisionComparisonModel {
  /** Seiten-ID → Kennzeichnung (neuerer Stand, sonst der ältere). */
  readonly pageDesignations: Readonly<Record<EntityId, string>>;
  /** Einträge der Art `template`, die Projektsymbole sind; sie heißen im Bericht „Symbol“. */
  readonly symbolIds?: readonly EntityId[] | undefined;
}

export interface ReportBuildContext {
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel;
  readonly connections: DerivedConnectionModel;
  /** core `createDeviceDesignationFormatter(state)`. */
  readonly formatDevice: DeviceDesignationFormatter;
  /**
   * M15 (optional, ADR 0093): Die Berichtsmodelle tragen zu jeder Pfadangabe das Zielobjekt (`…ObjectId`).
   * Standard `false`, damit die Modelle gleich bleiben.
   */
  readonly links?: boolean | undefined;
}

/** Filter (optional): nur diese Leisten/Kabel (Device-IDs). Fehlt er, alle. */
export interface ReportFilter {
  readonly deviceIds?: readonly EntityId[] | undefined;
}

export type BuildTerminalPlan = (
  ctx: ReportBuildContext,
  filter?: ReportFilter,
) => TerminalPlanModel;
export type BuildCablePlan = (ctx: ReportBuildContext, filter?: ReportFilter) => CablePlanModel;
export type BuildConnectionList = (ctx: ReportBuildContext) => ConnectionListModel;

// ---------------------------------------------------------------------------
// Tabelle (formatiert) – Grundlage für CSV und Seiten
// ---------------------------------------------------------------------------

/**
 * Stabile Spaltenschlüssel je Bericht (englisch, nie umbenennen; Reihenfolge = CSV-/Seitenreihenfolge).
 * Kopftexte aus dem `ReportTextCatalog` (`columns.<report>.<key>`). Die erste Spalte ist immer die Gruppe
 * (Leiste bzw. Kabel); in der Seitenansicht steht sie im Gruppenkopf statt in jeder Zeile.
 */
export const ReportColumnKeys = {
  terminalPlan: [
    'strip',
    'position',
    'kind',
    'terminal',
    'level',
    'type',
    'externalCable',
    'externalCore',
    'externalTarget',
    'bridge',
    'internalTarget',
    'path',
    'remark',
  ],
  cablePlan: [
    'cable',
    'cableType',
    'position',
    'core',
    'crossSection',
    'sideA',
    'sideB',
    'connectionNumber',
    'remark',
  ],
  connectionList: [
    'position',
    'number',
    'from',
    'to',
    'crossSection',
    'color',
    'cable',
    'core',
    'kind',
    'fromPath',
    'toPath',
  ],
  ...ArticleReportColumnKeys,
  ...PlcReportColumnKeys,
  ...CabinetReportColumnKeys,
  ...RevisionReportColumnKeys,
} as const satisfies Readonly<Record<ReportKind, readonly string[]>>;

export interface ReportColumn {
  readonly key: string;
  /** Kopftext in Berichtssprache. */
  readonly header: string;
  readonly align: TextHAlign;
  /** Spaltenbreite im Seitenlayout in 1/100 mm (Vorgabe aus reports, Summe passt in den Zeichenbereich). */
  readonly width: Coord;
}

export const ReportRowKinds = [
  'data',
  'accessory',
  'warning',
  /** M10: fester Hinweis (kein Problem im Projekt); Aufbau wie eine Warnzeile. */
  'note',
  ...ArticleReportRowKinds,
] as const;
export type ReportRowKind = (typeof ReportRowKinds)[number];

export interface ReportRow {
  readonly kind: ReportRowKind;
  /**
   * Zellen in Spaltenreihenfolge (gleiche Länge wie `columns`), formatiert: Zahlen mit dem
   * Dezimaltrennzeichen des Kontexts, Querschnitt ohne Einheit (`1,5`), mehrere Ziele mit `, ` getrennt.
   * Warnzeilen: Text in der ersten Datenspalte nach der Gruppenspalte, übrige Zellen ''.
   */
  readonly cells: readonly string[];
  /**
   * M6 (optional, ADR 0036): Rohwerte je Spalte (gleiche Länge wie `cells`) für Sortieren, Filtern und
   * Summen in `applyReportTemplate`. Fehlt das Feld oder ist ein Wert `null`, gilt der Zelltext.
   */
  readonly values?: readonly ReportCellValue[] | undefined;
  /** M15 (optional, ADR 0093): Sprungziel je Spalte (gleiche Länge wie `cells`), nur mit `ReportFormatOptions.links`. */
  readonly targets?: readonly (ReportCellTarget | null)[] | undefined;
}

/**
 * M6: Rohwert einer Zelle. Zahl: Mengen in 1/1000 (`Quantity`), Querschnitt in 1/1000 mm², Positionen
 * ganzzahlig; Geld als `{ amount, currency }` (articles.ts `MoneyAmount`, Summen je Währung).
 */
export type ReportCellValue =
  string | number | { readonly amount: number; readonly currency: string } | null;

export interface ReportGroup {
  /** Gruppenschlüssel (Kennzeichen der Leiste/des Kabels); '' bei der Verbindungsliste (eine Gruppe). */
  readonly key: string;
  /** Kopfzeile der Gruppe in der Seitenansicht, z. B. `Klemmenleiste =A1+S1-X1 – Einspeisung`. */
  readonly title: string;
  readonly rows: readonly ReportRow[];
  /** Strukturknoten der Leiste/des Kabels für das Schriftfeld der Berichtsseite (optional, M5 T9b); fehlt = `null`. */
  readonly functionNodeId?: EntityId | null;
  readonly locationNodeId?: EntityId | null;
}

export interface ReportTable {
  readonly kind: ReportKind;
  readonly language: Language;
  /** Berichtstitel, z. B. `Klemmenplan`. */
  readonly title: string;
  readonly columns: readonly ReportColumn[];
  readonly groups: readonly ReportGroup[];
}

export interface ReportFormatOptions {
  readonly language: Language;
  readonly decimalSeparator: ',' | '.';
  /** M15 (optional): `ReportRow.targets` füllen. Standard `false`. */
  readonly links?: boolean | undefined;
}

export type FormatReportTable = (model: ReportModel, options: ReportFormatOptions) => ReportTable;

/** Texte der Berichte je Sprache (packages/reports, Schlüssel → Text mit `{param}`-Platzhaltern). */
export type ReportTextCatalog = Readonly<Record<Language, Readonly<Record<string, string>>>>;

// ---------------------------------------------------------------------------
// Seitenmodell
// ---------------------------------------------------------------------------

/** Grundformen des Berichtsinhalts in Seitenkoordinaten (1/100 mm, ganzzahlig, y nach unten). */
export type ReportGraphic =
  | {
      readonly kind: 'line';
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      /** Linienbreite 1/100 mm (`ReportLayoutConstants`). */
      readonly width: number;
    }
  | {
      readonly kind: 'rect';
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly strokeWidth: number | null;
      readonly fill: Color | null;
    }
  | {
      readonly kind: 'text';
      /** Anker wie `TextObject.position` mit `hAlign`/`vAlign`. */
      readonly x: number;
      readonly y: number;
      readonly text: string;
      /** Versalhöhe in 1/100 mm. */
      readonly height: number;
      readonly hAlign: TextHAlign;
      readonly vAlign: TextVAlign;
      /** 0 oder 90 000 = senkrecht, von unten nach oben lesbar. Achtung: Das ist NICHT die Seitenkonvention (positiv = im Uhrzeigersinn); render zeichnet 90 000 als 270° (`ReportVerticalTextRotation`), Hüllkörper daher mit 270 000 messen. */
      readonly rotation: 0 | 90_000;
      /** Höchstbreite: render staucht per `scaleX` (wie Schriftfeld `maxWidth`), `null` = frei. */
      readonly maxWidth: number | null;
    };

/**
 * Eine Berichtsseite. Rahmen und Schriftfeld kommen aus der Vorlage (`templateId`, wie Schaltplanseiten);
 * die Platzhalter des Schriftfelds werden mit den Werten unten aufgelöst (`page.title` = `title`,
 * `page.designation` = `designation`, `page.number` = `index`, `page.index`/`page.count` = `index`/`count`,
 * `page.kind` = Berichtsname, `page.format`; Struktur aus `functionNodeId`/`locationNodeId`).
 */
export interface ReportPageLayout {
  readonly reportKind: ReportKind;
  /** 1-basiert innerhalb des Berichts. */
  readonly index: number;
  readonly count: number;
  readonly format: PageFormatId;
  readonly orientation: PageOrientation;
  /** Aufgelöste Vorlage (nie `null` in M5: Standardvorlage, falls keine gesetzt). */
  readonly templateId: EntityId;
  /** Seitentitel im Schriftfeld, z. B. `Klemmenplan =A1+S1-X1`. */
  readonly title: string;
  /** Seitenkennung im Schriftfeld, z. B. `KLP/2` (Kürzel aus dem Katalog + Index). */
  readonly designation: string;
  readonly functionNodeId: EntityId | null;
  readonly locationNodeId: EntityId | null;
  readonly graphics: readonly ReportGraphic[];
  /**
   * M6 (optional, ADR 0036): Berichtsdefinition, zu der die Seite gehört (Berichtsseite im Seitenbaum);
   * fehlt im Berichtsfenster ohne Definition. render-`pageId` dann `report:<definitionId>:<index>`.
   */
  readonly definitionId?: EntityId | undefined;
  /**
   * M6 (optional): Blatt x von y im Projekt (`ProjectPageOrder`). Fehlt es, zeigt das Schriftfeld wie in
   * M5 `index`/`count` innerhalb des Berichts.
   */
  readonly pageNumbering?: ProjectPageNumbering | undefined;
  /** M15 (optional): Klickflächen aus `ReportRow.targets`, auch auf Fortsetzungszeilen. */
  readonly links?: readonly ReportPageLink[] | undefined;
}

export interface ReportLayoutContext {
  readonly state: DocumentState;
  readonly settings: ReportSettings;
  readonly metrics: TextMetricsProvider;
}

/**
 * reports `layoutReportPages`: Tabelle auf Seiten verteilen. Regeln (ADR 0032): Zeichenbereich = innerer
 * Rahmen ohne Schriftfeld (core `computeFrameLayout`); Kopfzeile auf jeder Seite wiederholt; jede Gruppe
 * (Leiste, Kabel) beginnt auf einer neuen Seite (Klemmen-/Kabelplan), die Verbindungsliste läuft durch;
 * zu lange Zelltexte werden gestaucht (`maxWidth`), nie umgebrochen oder abgeschnitten. Leerer Bericht →
 * eine Seite mit Hinweistext.
 */
export type LayoutReportPages = (
  table: ReportTable,
  ctx: ReportLayoutContext,
) => readonly ReportPageLayout[];

/**
 * M6 (Review M5 N1): benannte Drehwerte für `ReportGraphic.rotation` – reports verwendet nur diese
 * Konstanten, render übersetzt `verticalUp` in die Seitenkonvention (270 000, `ReportVerticalTextRotation`).
 * Der Zahlenwert bleibt 90 000, damit Golden-Dateien unverändert bleiben.
 */
export const ReportTextRotations = {
  horizontal: 0,
  verticalUp: 90_000,
} as const satisfies Readonly<Record<string, 0 | 90_000>>;

/** Maße des Seitenlayouts (Feinschliff durch reports-bom, danach über Golden-Tests eingefroren). */
export const ReportLayoutConstants = {
  rowHeight: 500,
  headerRowHeight: 800,
  groupTitleHeight: 700,
  textHeight: 250,
  headerTextHeight: 250,
  groupTitleTextHeight: 350,
  cellPadding: 100,
  lineWidth: 18,
  frameLineWidth: 35,
} as const;

// ---------------------------------------------------------------------------
// CSV-Tabelle (Brücke zu io)
// ---------------------------------------------------------------------------

/**
 * Flache Tabelle für den CSV-Export: Kopfzeile + Zeilen (Gruppenspalte in jeder Zeile wiederholt,
 * Warnzeilen enthalten). Serialisierung in io (`SerializeCsv`, Dialekt, Kodierung).
 */
export interface CsvTable {
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

export type ReportTableToCsv = (table: ReportTable) => CsvTable;

// ---------------------------------------------------------------------------
// Darstellung (render) und Einstellungen
// ---------------------------------------------------------------------------

export interface ReportSceneContext {
  readonly state: DocumentState;
  readonly projectInfo: ProjectInfo;
  readonly language: Language;
  /** Übersetzer für Vorlagen-Beschriftungen (`TemplateGraphic.labelKey`). */
  readonly translate: (key: string) => string;
}

/**
 * render `buildReportPageDisplayList` (rein, DOM-frei): Blatt, Rahmen/Schriftfeld (gleiche Logik wie
 * Schaltplanseiten, Items mit `source.type = 'frame'`) und Berichtsinhalt (Items mit
 * `source.type = 'report'`, Strichfarbe/Textfarbe Schwarz `#000000`). `pageId` der Liste:
 * `report:<reportKind>:<index>`.
 */
export type BuildReportPageDisplayList = (
  page: ReportPageLayout,
  ctx: ReportSceneContext,
) => PageDisplayList;

/** Projekteinstellungen Berichte (nach Integration `ProjectSettings.reports`, Migration 6 trägt Standard ein). */
export interface ReportSettings {
  readonly pageFormat: PageFormatId;
  readonly orientation: PageOrientation;
  /** Rahmenvorlage der Berichtsseiten; `null` = `ProjectSettings.defaultTemplateId` bzw. Standardvorlage. */
  readonly templateId: EntityId | null;
}

export const DefaultReportSettings: ReportSettings = {
  pageFormat: 'A3',
  orientation: 'landscape',
  templateId: null,
};

export const ReportPerformanceBudget = {
  /** Klemmenplan 50 Leisten × 50 Einträge inkl. Tabelle und Seitenlayout, Median. */
  terminalPlanMs: 300,
  /** Verbindungsliste 5000 Verbindungen inkl. Seitenlayout, Median. */
  connectionListMs: 500,
} as const;
