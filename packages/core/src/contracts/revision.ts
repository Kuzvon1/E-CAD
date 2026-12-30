import type { Command, DocumentState } from './commands';
import type { EntityId } from './document';
import type { EcadResult } from './errors';
import type { ProjectInfo } from './project';
import type { ProjectJsonContent } from './projectJson';

/**
 * Revisionen und Vergleich zweier Stände (M10). Entscheidung:
 * docs/adr/0060-revisionen-und-staende.md.
 *
 * - `Revision` ist eine Entität (Undo, JSON-Ordner). Sie verweist über eine Prüfsumme auf den Stand.
 * - Der Stand selbst (ganzes Dokument, gepackt) liegt nur in der `.ecad`, nie im `DocumentSnapshot`, nie im
 *   JSON-Ordner. Fehlt er, ist der Vergleich nicht möglich; die Revision bleibt.
 */

// ---------------------------------------------------------------------------
// Entitäten
// ---------------------------------------------------------------------------

/** `open` → `checked` → `released`. Höchstens eine Revision ist nicht freigegeben, immer die letzte. */
export const RevisionStatuses = ['open', 'checked', 'released'] as const;
export type RevisionStatus = (typeof RevisionStatuses)[number];

/**
 * - `initial`: erste Revision, alle Seiten
 * - `derived`: Seite nicht bearbeitet, aber ihr Bild ist anders (z. B. Querverweis auf eine verschobene Spule)
 */
export const RevisionPageChanges = ['initial', 'added', 'changed', 'derived', 'removed'] as const;
export type RevisionPageChange = (typeof RevisionPageChanges)[number];

/** Eingefroren bei der Freigabe; `pageId` darf auf eine gelöschte Seite zeigen. */
export interface RevisionPage {
  readonly pageId: EntityId;
  readonly designation: string;
  readonly title: string;
  readonly change: RevisionPageChange;
  /** Änderungstext des Anwenders. */
  readonly note: string;
}

export interface Revision {
  readonly id: EntityId;
  /** Änderungsindex, z. B. `A`, `01`; eindeutig. */
  readonly label: string;
  /** Aufsteigend, eindeutig. */
  readonly sortIndex: number;
  readonly status: RevisionStatus;
  /** Anlass, erscheint in der Änderungsliste. */
  readonly description: string;
  readonly createdBy: string;
  /** Datum `JJJJ-MM-TT`, nie automatisch in core; '' = noch nicht. */
  readonly createdOn: string;
  readonly checkedBy: string;
  readonly checkedOn: string;
  readonly releasedBy: string;
  readonly releasedOn: string;
  /** Nach Blattreihenfolge, gelöschte Seiten zuletzt. */
  readonly pages: readonly RevisionPage[];
  /** Stand bei der Freigabe; `null` nur vor der Freigabe. */
  readonly stateChecksum: string | null;
}

export const RevisionLabelSchemes = ['letters', 'numbers'] as const;
export type RevisionLabelScheme = (typeof RevisionLabelSchemes)[number];

/** `ProjectSettings.revisions`. */
export interface RevisionSettings {
  readonly labelScheme: RevisionLabelScheme;
  /** Freigabe nur nach „geprüft“. */
  readonly requireCheck: boolean;
}

export const DefaultRevisionSettings: RevisionSettings = {
  labelScheme: 'letters',
  requireCheck: false,
};

export const RevisionLimits = {
  labelPattern: '^[A-Za-z0-9][A-Za-z0-9._-]{0,7}$',
  descriptionMaxLength: 500,
  nameMaxLength: 100,
  noteMaxLength: 300,
  datePattern: '^\\d{4}-\\d{2}-\\d{2}$',
  checksumPattern: '^[0-9a-f]{64}$',
  maxRevisions: 1_000,
} as const;

/** core: A, B … Z, AA (ohne I und O) bzw. 1, 2 …; überspringt vergebene. */
export type SuggestRevisionLabel = (state: DocumentState) => string;

/** Stand der jüngsten freigegebenen Revision, gegen den das Verwerfen geprüft wird. */
export interface ReleasedBaseline {
  /** Prüfsumme, unter der der Stand geladen wurde (`Revision.stateChecksum`). */
  readonly checksum: string;
  readonly state: DocumentState;
  /** Projektangaben im Stand (`before`) und jetzt (`after`). */
  readonly project: {
    readonly before: RevisionProjectTexts;
    readonly after: RevisionProjectTexts;
  };
}

/** core `revision/commands.ts`. Fehler → `params.reason`. */
export interface RevisionCommandFactories {
  /** Nur wenn keine offene oder geprüfte Revision besteht. */
  openRevision(input: Pick<Revision, 'label' | 'description' | 'createdBy' | 'createdOn'>): Command;
  /** Bezeichnung, Anlass, Seitenliste und Notizen; nur solange nicht freigegeben. */
  updateRevision(
    id: EntityId,
    patch: Partial<Pick<Revision, 'label' | 'description' | 'pages'>>,
  ): Command;
  markChecked(id: EntityId, by: string, on: string): Command;
  /** Zurück in Bearbeitung; löscht `checkedBy` und `checkedOn`. */
  returnToOpen(id: EntityId): Command;
  /** `pages` und `stateChecksum` gehören zum selben Dokumentstand. */
  releaseRevision(
    id: EntityId,
    input: Pick<Revision, 'releasedBy' | 'releasedOn' | 'pages'> & {
      readonly stateChecksum: string;
    },
  ): Command;
  /**
   * Nur nicht freigegebene. Gibt es eine freigegebene Vorgängerin, muss das Projekt ihrem Stand entsprechen:
   * Sonst stünde „freigegeben“ auf einem Inhalt, den niemand freigegeben hat (ADR 0060). Dafür gehört deren Stand
   * mit; fehlt er oder ist es ein anderer → `revisionBaselineMissing`, weicht das Projekt ab →
   * `revisionHasChanges`.
   */
  deleteOpenRevision(id: EntityId, released?: ReleasedBaseline): Command;
}

// ---------------------------------------------------------------------------
// Stände (db, Main)
// ---------------------------------------------------------------------------

/**
 * Inhalt eines Stands: wie im JSON-Ordner, `revisions` leer. Prüfsumme = SHA-256 (hex,
 * klein) über UTF-8 von `canonicalJson(ArchivedState)`; gepackt wird mit gzip. Ältere Stände werden beim Lesen
 * mit denselben Schritten umgesetzt wie der JSON-Ordner (`UpgradeProjectContent`); die gespeicherten Bytes und
 * die Prüfsumme bleiben.
 */
export interface ArchivedState {
  readonly documentVersion: number;
  readonly content: ProjectJsonContent;
}

export interface ArchivedStateInfo {
  readonly checksum: string;
  readonly documentVersion: number;
  /** Gepackt. */
  readonly byteLength: number;
  readonly createdAt: string;
}

export const ArchivedStateLimits = {
  maxPackedBytes: 256 * 1024 * 1024,
  maxUnpackedBytes: 512 * 1024 * 1024,
} as const;

/**
 * Ergänzung der Sitzung in db. Ablage nach Prüfsumme: Derselbe Stand liegt nur einmal in der Datei. Stände ohne
 * Verweis (nach Undo) entfernt db beim Öffnen, nie beim Speichern, damit Redo möglich bleibt.
 */
export interface ArchivedStateStore {
  /** Setzt dirty. Prüfsumme und Packen macht der Aufrufer (Worker), db prüft nur Form und Grenzen. */
  putState(
    info: ArchivedStateInfo,
    packed: Uint8Array,
    /** M15: Bilder des Stands; sie bleiben in der Datei, solange der Stand liegt. */
    imageHashes: readonly string[],
  ): Promise<EcadResult<null>>;
  /** Fehlt er: `VALIDATION_FAILED` mit `params.reason` `stateMissing`. */
  getState(
    checksum: string,
  ): Promise<EcadResult<{ readonly info: ArchivedStateInfo; readonly packed: Uint8Array }>>;
  listStates(): Promise<EcadResult<readonly ArchivedStateInfo[]>>;
}

// ---------------------------------------------------------------------------
// Vergleich (abgeleitet, nie gespeichert)
// ---------------------------------------------------------------------------

export const RevisionSubjects = [
  'project',
  'structure',
  'page',
  'device',
  'wire',
  'terminalStrip',
  'cable',
  'plc',
  'cabinet',
  'potential',
  'article',
  'graphic',
  'translation',
  'rule',
  'template',
] as const;
export type RevisionSubject = (typeof RevisionSubjects)[number];

/**
 * - `electrical`: Verbindungen, Querschnitt, Farbe, Nummer, Anschluss- und Kanalzuordnung, Potenziale
 * - `parts`: Artikel, Mengen, Typen
 * - `text`: Bezeichnungen und Texte
 * - `layout`: nur Lage oder Darstellung
 * - `data`: Einstellungen, Vorlagen, Regeln
 */
export const RevisionAspects = ['electrical', 'parts', 'text', 'layout', 'data'] as const;
export type RevisionAspect = (typeof RevisionAspects)[number];

export interface RevisionFieldChange {
  /** i18n `revision.fields.<field>`. */
  readonly field: string;
  readonly before: string | null;
  readonly after: string | null;
}

/**
 * Eine Änderung aus Sicht des Anwenders. Teile zählen zu ihrem Besitzer: Klemme → Leiste, Ader → Kabel, Kanal →
 * SPS-Baugruppe, Artikelzuordnung und Platzierung → Betriebsmittel. Umbenannt bleibt dasselbe Ding (gleiche ID).
 */
export interface RevisionChange {
  readonly subject: RevisionSubject;
  readonly subjectId: EntityId;
  readonly action: 'added' | 'removed' | 'changed';
  readonly aspects: readonly RevisionAspect[];
  /** Danach, bei `removed` davor. */
  readonly designation: string;
  readonly fields: readonly RevisionFieldChange[];
  readonly pageIds: readonly EntityId[];
}

export interface RevisionComparison {
  /** Nach Art, dann natürlich nach Kennzeichen. */
  readonly changes: readonly RevisionChange[];
  /** Betroffene Seiten mit leerer `note`; Nachfolger von `Revision.pages`. */
  readonly pages: readonly RevisionPage[];
  readonly counts: Readonly<Record<RevisionAspect, number>>;
}

/** Projektangaben neben dem Dokument (Schriftfeldquellen `project.name`, `project.description`). */
export type RevisionProjectTexts = Pick<ProjectInfo, 'name' | 'description'>;

/**
 * core `compareStates`: über `diffSnapshots`, dazu die gedruckten Teile jeder Seite in beiden Ständen für die
 * Seitenliste. Rein, deterministisch. `revision` und `ruleException` zählen nicht. Gleiche Stände → leer.
 * Ohne `project` gelten Name und Beschreibung als unverändert (und leer).
 *
 * `display`: Sprachsichten derselben Stände. Welche Änderungen und Zeilen es gibt und ihre Reihenfolge bestimmen
 * allein `before`/`after`; nur Werte, Bezeichnungen und Seitentitel kommen, je Entität, aus `display`.
 */
export type CompareStates = (
  before: DocumentState,
  after: DocumentState,
  project?: { readonly before: RevisionProjectTexts; readonly after: RevisionProjectTexts },
  display?: { readonly before: DocumentState; readonly after: DocumentState },
) => RevisionComparison;

// ---------------------------------------------------------------------------
// Schriftfeld
// ---------------------------------------------------------------------------

/** Spalten der Änderungsliste im Schriftfeld. */
export const TitleBlockRevisionColumns = [
  'label',
  'date',
  'description',
  'author',
  'checkedBy',
  'releasedBy',
] as const;
export type TitleBlockRevisionColumn = (typeof TitleBlockRevisionColumns)[number];

/** Letzte Revision: Index, Status in Projektsprache (`in Arbeit`, `geprüft`, `freigegeben`), Datum. */
export const TitleBlockRevisionSources = [
  'revision.label',
  'revision.status',
  'revision.date',
  'page.revision.label',
] as const;

/**
 * Zeile 1 = neueste. `project.revision.*`: alle Revisionen; `page.revision.*`: nur Revisionen, die diese Seite
 * nennen, mit der Seitennotiz statt des Anlasses, falls vorhanden. Leere Zeilen bleiben leer.
 */
export type TitleBlockRevisionSource =
  | (typeof TitleBlockRevisionSources)[number]
  | `project.revision.${number}.${TitleBlockRevisionColumn}`
  | `page.revision.${number}.${TitleBlockRevisionColumn}`;

export const TitleBlockRevisionLimits = { maxLines: 10 } as const;

// ---------------------------------------------------------------------------
// Berichte
// ---------------------------------------------------------------------------

/**
 * - `revisionList`: Revisionen mit ihren Seiten aus den Entitäten; auch als Berichtsseite.
 * - `revisionComparison`: Vergleich zweier Stände; nur im Fenster und als Export, nicht als Berichtsseite.
 */
export const RevisionReportKinds = ['revisionList', 'revisionComparison'] as const;
export type RevisionReportKind = (typeof RevisionReportKinds)[number];

export interface RevisionListRow {
  readonly revisionId: EntityId;
  readonly label: string;
  readonly status: RevisionStatus;
  readonly date: string;
  readonly author: string;
  readonly releasedBy: string;
  /** `null` = Kopfzeile der Revision. */
  readonly page: RevisionPage | null;
  /** Anlass bzw. Seitennotiz. */
  readonly text: string;
}

export interface RevisionListModel {
  readonly kind: 'revisionList';
  /** Neueste Revision zuerst. */
  readonly rows: readonly RevisionListRow[];
}

export interface RevisionComparisonModel {
  readonly kind: 'revisionComparison';
  readonly beforeLabel: string;
  readonly afterLabel: string;
  readonly comparison: RevisionComparison;
}

export const RevisionPerformanceBudget = {
  /** `compareStates`, 500 Seiten, 76 500 Objekte, 1 % geändert, ohne Aufbau der Zustände. */
  compareMs: 1_500,
  /** Stand ablegen im Worker, dasselbe Projekt (gemessen 2,3 s für JSON und gzip). */
  archiveMs: 5_000,
} as const;
