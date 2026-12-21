import type { ArticleReportBuildContext, ArticleReportKind } from './bom';
import type { EntityKind } from './changes';
import type { Command, DocumentState } from './commands';
import type { EntityId, PageFormatId, PageOrientation } from './document';
import type { EcadResult } from './errors';
import type { Coord } from './geometry';
import type { Language } from './project';
import type {
  ReportFilter,
  ReportKind,
  ReportLayoutContext,
  ReportPageLayout,
  ReportTable,
} from './reports';
import type { TitleBlockFieldSource } from './titleBlock';

/**
 * Berichtsseiten im Seitenbaum und anpassbare Berichtsvorlagen (M6). Entscheidung:
 * docs/adr/0036-berichtsseiten-und-berichtsvorlagen.md, Persistenz docs/adr/0038-persistenz-migration-7.md.
 *
 * - Gespeichert wird je Bericht im Projekt eine **Berichtsdefinition** (`ReportDefinition`, Entität
 *   `reportDefinition`): Art, Abschnitt (vorn/hinten), Reihenfolge, Vorlage, Filter, Format. Die SEITEN selbst
 *   werden NICHT gespeichert, sondern bei Bedarf berechnet (`BuildReportPageSet`) – sie sind damit immer
 *   aktuell („automatisch aktualisiert“), und Undo/Redo betrifft nur Definitionen.
 * - Berichtsseiten tragen eine eigene Kennung je Bericht (`STL/1`, `KLP/3`), keine Nummer im Struktur-
 *   Seitenbaum; dadurch gibt es keine Nummernkollisionen mit Schaltplanseiten, wenn ein Bericht wächst.
 * - **Berichtsvorlage** (`ReportTemplate`, Entität `reportTemplate`): Spaltenauswahl/-reihenfolge/-breite,
 *   Sortierung, Gruppierung, Filter, Summen, Seitenumbruch je Gruppe, Deckblatt-Layout. Mitgelieferte
 *   Standardvorlagen leben im Code von packages/reports (`templateId = null`). Austauschdatei
 *   `*.ecadreport.json` (Format `ecad-studio.report-template` v1), Prüfung ladetolerant (ADR 0023).
 */

/** Alle Berichtsarten (M5 + M6). Nach der Integration (articleModel.ts) gleich `ReportKind`. */
export type AnyReportKind = ReportKind | ArticleReportKind;

// ---------------------------------------------------------------------------
// Vorlage
// ---------------------------------------------------------------------------

export interface ReportTemplateColumn {
  /** Spaltenschlüssel aus `ReportColumnKeys[kind]` (bzw. `ArticleReportColumnKeys`). */
  readonly key: string;
  readonly visible: boolean;
  /** Breite in 1/100 mm; `null` = Vorgabe aus reports. */
  readonly width: Coord | null;
  /** Eigener Kopftext; '' = Text aus dem Katalog (Berichtssprache). */
  readonly header: string;
}

export const ReportSortDirections = ['asc', 'desc'] as const;
export type ReportSortDirection = (typeof ReportSortDirections)[number];

export interface ReportSortKey {
  readonly column: string;
  readonly direction: ReportSortDirection;
}

/**
 * Filteroperatoren über `ReportRow.values` (fehlt der Wert: Zelltext). Text-Vergleiche ohne Groß-/Klein-
 * schreibung (einfache Faltung A–Z/Ä/Ö/Ü, kein Locale), Zahlen numerisch.
 */
export const ReportFilterOperators = [
  'equals',
  'notEquals',
  'contains',
  'notContains',
  'startsWith',
  'isEmpty',
  'isNotEmpty',
  'greaterThan',
  'lessThan',
] as const;
export type ReportFilterOperator = (typeof ReportFilterOperators)[number];

export interface ReportFilterRule {
  readonly column: string;
  readonly operator: ReportFilterOperator;
  /** Vergleichswert (Text; Zahlen mit Punkt oder Komma). Bei `isEmpty`/`isNotEmpty` ''. */
  readonly value: string;
}

/** Ein Feld des Deckblatts. `source` wie Schriftfeld-Platzhalter (`project.name`, `project.property.customer` …). */
export interface CoverSheetFieldDefinition {
  readonly source: TitleBlockFieldSource;
  /** Beschriftung; '' = keine Beschriftung (nur Wert). */
  readonly label: string;
  readonly emphasis: 'title' | 'normal';
}

/** Deckblatt: Felder untereinander im Zeichenbereich, Lage als Anteil der Zeichenbereichshöhe. */
export interface CoverSheetLayout {
  readonly fields: readonly CoverSheetFieldDefinition[];
  /** Oberkante des ersten Felds, 0..1000 (Promille der Zeichenbereichshöhe). */
  readonly topPermille: number;
}

export interface ReportTemplateBody {
  readonly reportKind: AnyReportKind;
  /** Reihenfolge = Ausgabereihenfolge; nicht genannte Schlüssel sind ausgeblendet. */
  readonly columns: readonly ReportTemplateColumn[];
  /** Stabile Sortierung nach diesen Schlüsseln (leer = Reihenfolge des Modells). */
  readonly sort: readonly ReportSortKey[];
  /**
   * Gruppierung: Spaltenschlüssel aus `ReportTemplateCapabilities[kind].groupable` oder `null` = Gruppierung
   * des Modells (M5-Berichte: je Leiste/Kabel). Bei der Stückliste wählt dies `BomOptions.grouping`.
   */
  readonly groupBy: string | null;
  /** UND-verknüpft. */
  readonly filters: readonly ReportFilterRule[];
  /** Spalten mit Summenzeile je Gruppe und Gesamt (nur `ReportTemplateCapabilities[kind].summable`). */
  readonly sums: readonly string[];
  readonly newPagePerGroup: boolean;
  /** Art-spezifische Optionen, z. B. Stückliste `includeAccessories`; unbekannte Schlüssel werden ignoriert. */
  readonly options: Readonly<Record<string, string | number | boolean>>;
  /** Nur bei `coverSheet`, sonst `null`. */
  readonly coverSheet: CoverSheetLayout | null;
}

/** Projektvorlage (Entität `reportTemplate`). */
export interface ReportTemplate extends ReportTemplateBody {
  readonly id: EntityId;
  /** Eindeutig je Projekt, Muster `ReportTemplateLimits.namePattern`. */
  readonly name: string;
  readonly description: string;
}

export const ReportTemplateFileFormat = 'ecad-studio.report-template' as const;
export const ReportTemplateFileVersion = 1 as const;

/** Austauschdatei `*.ecadreport.json`. */
export interface ReportTemplateFile {
  readonly format: typeof ReportTemplateFileFormat;
  readonly version: typeof ReportTemplateFileVersion;
  readonly name: string;
  readonly description: string;
  readonly template: ReportTemplateBody;
}

export const ReportTemplateLimits = {
  namePattern: '^\\S(?:.{0,62}\\S)?$',
  descriptionMaxLength: 500,
  maxColumns: 40,
  maxSortKeys: 5,
  maxFilters: 20,
  filterValueMaxLength: 200,
  headerMaxLength: 100,
  maxCoverFields: 30,
  coverLabelMaxLength: 100,
  maxTemplates: 500,
  maxFileBytes: 1024 * 1024,
} as const;

/** Was eine Berichtsart erlaubt (reports `ReportTemplateCapabilities`, je Art). */
export interface ReportTemplateCapability {
  readonly groupable: readonly string[];
  readonly sortable: readonly string[];
  readonly summable: readonly string[];
}

/**
 * reports `validateReportTemplateFile` (für Import in Main und Laden): Format/Version streng, unbekannte
 * Felder entfernt mit Warnung (ADR 0023), unbekannte Spalten-/Sortier-/Filterschlüssel entfernt mit Warnung,
 * Grenzen. Fehler → `INVALID_TEMPLATE_FILE` mit `detail`.
 */
export type ValidateReportTemplateFile = (
  payload: unknown,
) => EcadResult<{ readonly file: ReportTemplateFile; readonly warnings: readonly string[] }>;

/** reports: mitgelieferte Standardvorlage je Art (deutsches Layout, sofort brauchbar). */
export type GetBuiltinReportTemplate = (
  kind: AnyReportKind,
  language: Language,
) => ReportTemplateBody;

/**
 * reports `applyReportTemplate` (rein, deterministisch): auf eine `ReportTable` (aus `formatReportTable`)
 * in dieser Reihenfolge anwenden: Filter (Warnzeilen bleiben immer) → ggf. Neugruppierung nach `groupBy`
 * (Warnzeilen in die Gruppe ihrer Herkunft, sonst eine Gruppe „Hinweise“ am Ende) → stabile Sortierung je
 * Gruppe (natürlich, codepunktbasiert; Warnzeilen am Gruppenende) → Spaltenauswahl/-reihenfolge/-breite/
 * -kopf → Summenzeilen (`ReportRowKind 'sum'`, Geld je Währung eine Zeile). Mit der Standardvorlage einer
 * M5-Art ist das Ergebnis identisch zur Eingabe (M5-Golden bleiben bytegleich).
 */
export type ApplyReportTemplate = (table: ReportTable, template: ReportTemplateBody) => ReportTable;

// ---------------------------------------------------------------------------
// Berichtsdefinition (Entität `reportDefinition`)
// ---------------------------------------------------------------------------

/** `front`: vor den Projektseiten (Deckblatt, Inhaltsverzeichnis); `back`: dahinter (Listen, Pläne). */
export const ReportSections = ['front', 'back'] as const;
export type ReportSection = (typeof ReportSections)[number];

export interface ReportDefinition {
  readonly id: EntityId;
  readonly reportKind: AnyReportKind;
  readonly section: ReportSection;
  /** Reihenfolge im Abschnitt (aufsteigend, Gleichstand nach `id`). */
  readonly sortIndex: number;
  /** Titel im Seitenbaum/Schriftfeld; '' = Katalogtitel der Art (`Stückliste`). */
  readonly title: string;
  /** Projektvorlage oder `null` = mitgelieferte Standardvorlage der Art. */
  readonly templateId: EntityId | null;
  /** Nur diese Leisten/Kabel/Betriebsmittel (wie M5 `ReportFilter`), fehlt = alle. */
  readonly filter: ReportFilter;
  /** `null` = `ProjectSettings.reports`. */
  readonly pageFormat: PageFormatId | null;
  readonly orientation: PageOrientation | null;
  /** Rahmenvorlage; `null` = `ProjectSettings.reports.templateId` bzw. Standard. */
  readonly frameTemplateId: EntityId | null;
  /** Kürzel der Seitenkennung; '' = Katalogkürzel (`STL`, `BML`, `IHV`, `DB`, `KLP`, `KBP`, `VBL`). */
  readonly designationPrefix: string;
}

export const ReportDefinitionLimits = {
  maxDefinitions: 200,
  titleMaxLength: 100,
  designationPrefixPattern: '^[A-Za-z0-9ÄÖÜäöü]{1,8}$',
} as const;

/** Befehlsfabriken (core `commands/reportDefinitions.ts`). Fehler → `params.reason`. */
export interface ReportDefinitionCommandFactories {
  createDefinition(input: Omit<ReportDefinition, 'id' | 'sortIndex'>): Command;
  updateDefinition(id: EntityId, patch: Partial<Omit<ReportDefinition, 'id'>>): Command;
  moveDefinitions(
    ids: readonly EntityId[],
    section: ReportSection,
    beforeId: EntityId | null,
  ): Command;
  deleteDefinitions(ids: readonly EntityId[]): Command;
  /**
   * „Standardberichte anlegen“: fehlende Definitionen in dieser Reihenfolge – vorn Deckblatt, Inhalts-
   * verzeichnis; hinten Betriebsmittelliste, Stückliste, Klemmenplan, Kabelplan, Verbindungsliste.
   */
  createDefaultDefinitions(): Command;
  createTemplate(input: Omit<ReportTemplate, 'id'>): Command;
  updateTemplate(id: EntityId, patch: Partial<Omit<ReportTemplate, 'id'>>): Command;
  /** Definitionen, die sie nutzen, fallen auf `templateId = null` zurück (im selben ChangeSet). */
  deleteTemplate(id: EntityId): Command;
}

// ---------------------------------------------------------------------------
// Seiten des Projekts (Reihenfolge, Nummerierung)
// ---------------------------------------------------------------------------

export type ProjectPageRef =
  | { readonly type: 'page'; readonly pageId: EntityId }
  | { readonly type: 'report'; readonly definitionId: EntityId; readonly index: number };

export interface ProjectPageOrderEntry {
  readonly ref: ProjectPageRef;
  /** Laufende Blattnummer (1-basiert). */
  readonly sheet: number;
  /** `=A1+S1/3` bzw. `STL/2`. */
  readonly designation: string;
  readonly title: string;
}

/**
 * Reihenfolge aller Blätter: Berichte `front` (nach `sortIndex`, je Bericht alle Seiten), dann Projektseiten
 * in Seitenbaum-Reihenfolge, dann Berichte `back`.
 */
export interface ProjectPageOrder {
  readonly entries: readonly ProjectPageOrderEntry[];
}

/**
 * reports `buildProjectPageOrder` (rein). `reportPageCounts`: Seitenzahl je Definition (fehlt = 0, z. B.
 * noch nicht berechnet). Ohne Definitionen ist die Reihenfolge die des Seitenbaums (M1–M5 unverändert).
 */
export type BuildProjectPageOrder = (
  state: DocumentState,
  reportPageCounts: ReadonlyMap<EntityId, number>,
) => ProjectPageOrder;

/** Blatt x von y für Schriftfeld-Platzhalter `page.index`/`page.count` (SceneContext.pageNumbering). */
export interface ProjectPageNumbering {
  readonly index: number;
  readonly count: number;
}

// ---------------------------------------------------------------------------
// Berechnung der Berichtsseiten
// ---------------------------------------------------------------------------

export interface ReportPageSetContext {
  readonly build: ArticleReportBuildContext;
  readonly layout: ReportLayoutContext;
  readonly language: Language;
  readonly decimalSeparator: ',' | '.';
}

/**
 * reports `buildReportPages` (rein): eine Definition → Seiten. Modell → Tabelle → `applyReportTemplate` →
 * `layoutReportPages` (bzw. Deckblatt-Layout). Jede Seite trägt `definitionId`, ihre Kennung
 * `<Kürzel>/<i>` und `sheet`-Nummer aus `ctx.build.pageOrder`.
 */
export type BuildReportPages = (
  definition: ReportDefinition,
  ctx: ReportPageSetContext,
) => readonly ReportPageLayout[];

export interface ReportPageSet {
  /** Seiten je Definition. */
  readonly pages: ReadonlyMap<EntityId, readonly ReportPageLayout[]>;
  readonly order: ProjectPageOrder;
}

/**
 * reports `buildReportPageSet`: alle Definitionen; Inhaltsverzeichnis zuletzt mit Fixpunkt (bom.ts
 * `BuildTableOfContents`). `previous`: letztes Ergebnis; Definitionen, deren Abhängigkeiten
 * (`ReportKindDependencies`) sich laut `changedKinds` nicht geändert haben, werden übernommen.
 */
export type BuildReportPageSet = (
  state: DocumentState,
  ctx: Omit<ReportPageSetContext, 'build'> & {
    readonly build: Omit<ArticleReportBuildContext, 'pageOrder'>;
  },
  previous?: { readonly set: ReportPageSet; readonly changedKinds: ReadonlySet<EntityKind> },
) => ReportPageSet;

/**
 * Abhängigkeiten je Berichtsart (Entitätsarten, deren Änderung eine Neuberechnung auslöst). `'*'` = jede
 * Änderung (Verbindungen hängen an Leitungsgeometrie). Die Desktop-App rechnet nach einem Commit entprellt
 * nur betroffene Definitionen neu. Einstellungen (`settings`) und Definitionen/Vorlagen lösen immer aus.
 */
export type ReportKindDependencyMap = Readonly<Record<AnyReportKind, readonly EntityKind[] | '*'>>;
