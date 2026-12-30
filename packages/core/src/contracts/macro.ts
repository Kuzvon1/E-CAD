import type { Command, DocumentState } from './commands';
import type { PageDiscipline } from './disciplines';
import type { DocumentSnapshot, EntityId } from './document';
import type { ClipboardPayload } from './editing';
import type { EcadResult } from './errors';
import type { Point, Size } from './geometry';
import type { LocalizedText, SymbolLibraryFile } from './symbol';
import type { PotentialType } from './wiring';

/**
 * Makros (Fensterschablonen): wiederverwendbarer Ausschnitt EINER Seite mit Platzhaltern (M11).
 * Entscheidung: docs/adr/0065-makros.md. Inhalt ist die Nutzlast der Zwischenablage, eingefügt wird über dieselbe
 * Funktion wie beim Einfügen (`planPaste` in commands/clipboard.ts).
 */
export const MacroFormat = {
  id: 'ecad-studio.macro',
  version: 3,
  /** M15: Geschrieben wird `version` nur mit Bildern, sonst diese Fassung (ADR 0095). */
  versionWithoutImages: 2,
  /** Älteste lesbare Fassung; der Leser setzt sie auf `version` um (ADR 0090). */
  oldestVersion: 1,
  fileExtension: 'ecadmacro.json',
} as const;

export const MacroLimits = {
  nameMaxLength: 100,
  descriptionMaxLength: 1_000,
  categoryMaxLength: 100,
  maxKeywords: 32,
  keywordMaxLength: 40,
  maxObjects: 5_000,
  maxPlaceholders: 64,
  placeholderKeyPattern: '^[a-z][a-zA-Z0-9]{0,31}$',
  labelMaxLength: 100,
  valueMaxLength: 500,
  maxValueSets: 200,
  maxBindingsPerPlaceholder: 500,
  fileMaxBytes: 16 * 1024 * 1024,
  maxLibraryFiles: 5_000,
} as const;

/** Textfelder, in denen `{{schluessel}}` ersetzt wird. Überall sonst bleibt der Text, wie er ist. */
export const MacroTextFields = [
  'text.content',
  'device.description',
  'device.property',
  'continuation.name',
  'potential.name',
] as const;
export type MacroTextField = (typeof MacroTextFields)[number];

/** Felder, die kein Text sind, hängen über ihre ID am Platzhalter. */
export type MacroBinding =
  | { readonly field: 'wire.crossSection'; readonly objectId: EntityId }
  | { readonly field: 'wire.color'; readonly objectId: EntityId }
  | { readonly field: 'articleAssignment.article'; readonly assignmentId: EntityId };

/**
 * `value` je Art: `text` freier Text; `crossSection` ganze Zahl in 1/1000 mm² oder ''; `color` Kürzel nach
 * `WireColorPattern` oder ''; `article` ID eines Artikels aus `content.articles` (dort dürfen auch Artikel stehen, die
 * erst ein Wertesatz benutzt).
 */
export const MacroPlaceholderKinds = ['text', 'crossSection', 'color', 'article'] as const;
export type MacroPlaceholderKind = (typeof MacroPlaceholderKinds)[number];

export interface MacroPlaceholder {
  readonly key: string;
  readonly kind: MacroPlaceholderKind;
  readonly label: string;
  readonly defaultValue: string;
  /** Leer bei `text`; dort gelten die Marken im Text. */
  readonly bindings: readonly MacroBinding[];
}

/** Benannter Satz zusammengehöriger Werte, z. B. „2,2 kW“. Fehlende Schlüssel → `defaultValue`. */
export interface MacroValueSet {
  readonly name: string;
  readonly values: Readonly<Record<string, string>>;
}

export interface Macro {
  /** UUID; gleiche ID beim Import = neue Fassung desselben Makros. */
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Ordner in der Bibliothek, Ebenen mit `/`; '' = oberste Ebene. */
  readonly category: string;
  readonly keywords: readonly string[];
  /** Fachrichtung der Quellseite; Einfügen nur auf passende Seiten (`AllowedRepresentations`). */
  readonly discipline: PageDiscipline;
  readonly placeholders: readonly MacroPlaceholder[];
  readonly valueSets: readonly MacroValueSet[];
  /**
   * `sourceProjectId` ist immer ''. Alle Objekte tragen dieselbe `pageId`. Eigene Layer, Strukturknoten und
   * Leitungsnummern sind nicht enthalten; `cabinetView` ist nicht erlaubt. Kabel und Adern stehen auch dann darin,
   * wenn nur die Leitung und keine Kabeldefinitionslinie zum Ausschnitt gehört.
   */
  readonly content: ClipboardPayload;
}

export interface MacroFile {
  readonly format: typeof MacroFormat.id;
  readonly formatVersion: number;
  readonly macro: Macro;
}

/** Hinweise beim Erstellen; keiner verhindert das Speichern. */
export type MacroNotice =
  /** Kontakte ohne Spule bzw. Spule ohne ihre Kontakte: Teile des Betriebsmittels liegen außerhalb. */
  | { readonly code: 'devicePartial'; readonly deviceId: EntityId }
  | { readonly code: 'wireCut'; readonly objectId: EntityId }
  | { readonly code: 'cabinetViewDropped'; readonly objectId: EntityId }
  | { readonly code: 'placeholderUnused'; readonly key: string };

/** core `macro/create.ts`, rein. Objekte verschiedener Seiten → `macroSeveralPages`, leer → `macroEmpty`. */
export type CreateMacro = (
  state: DocumentState,
  objectIds: readonly EntityId[],
  data: Omit<Macro, 'discipline' | 'content'>,
) => EcadResult<{ readonly macro: Macro; readonly notices: readonly MacroNotice[] }>;

/**
 * core `macro/validate.ts`. Fremde Dateien sind nicht vertrauenswürdig: Form, Grenzen, Marken und Bindungen prüfen,
 * dann den Inhalt mit Vorgabewerten als kleines Projekt mit einer Seite über `createDocumentState` laden. Damit gelten
 * dieselben Prüfungen wie für Projektdateien. Unbekannte Felder: `strip` beim Import (ADR 0023), sonst `reject`.
 * `VALIDATION_FAILED` mit `params.reason` `macroInvalid`, `macroTooNew`, `macroUnknownPlaceholder`, `macroTooLarge`.
 */
export type ValidateMacroFile = (
  raw: unknown,
  options: { readonly unknownFields: 'reject' | 'strip' },
) => EcadResult<{ readonly file: MacroFile; readonly strippedFields: readonly string[] }>;

/**
 * core `macro/preview.ts`: Makro mit eingesetzten Werten als eigenständiges Dokument mit einer Seite. Grundlage für
 * Vorschaubild und Vorschau am Cursor (render `buildPageDisplayList`), nie zum Bearbeiten.
 */
export type BuildMacroPreview = (
  macro: Macro,
  values: Readonly<Record<string, string>>,
) => EcadResult<{
  readonly snapshot: DocumentSnapshot;
  readonly pageId: EntityId;
  readonly size: Size;
}>;

export interface InsertMacroOptions {
  readonly targetPageId: EntityId;
  /** Zielpunkt für `content.anchor`. */
  readonly position: Point;
  /** Fehlende Schlüssel → Vorgabewert. */
  readonly values: Readonly<Record<string, string>>;
  /** Betriebsmittel des Makros (Quell-ID) an ein vorhandenes hängen statt ein neues anzulegen. */
  readonly deviceTargets?: Readonly<Record<EntityId, EntityId>> | undefined;
  /**
   * SPS-Baugruppe des Makros (Quell-ID des Betriebsmittels) → `PlcModule.id` im Projekt; die Symbole bekommen dort die
   * nächsten freien Kanäle passender Art. Ohne Eintrag bleiben sie lose.
   */
  readonly plcTargets?: Readonly<Record<EntityId, EntityId>> | undefined;
  /**
   * Mitgelieferte Bibliotheken. Trägt ein Symbol des Makros deren ID, aber eine andere Bedeutung (Anschlüsse,
   * Durchgänge, Brücken, Funktions- oder Kontaktart, Darstellung), oder kennt die Bibliothek den Schlüssel
   * nicht, wird es ein eigenes Projektsymbol; sonst gilt die Fassung der Bibliothek bzw. des Projekts.
   */
  readonly builtinLibraries: readonly SymbolLibraryFile[];
}

/** Symbol, das sich als mitgeliefert ausgibt und als eigenes Projektsymbol hineinkommt. */
export interface OwnSymbolNotice {
  readonly libraryId: string;
  readonly key: string;
  readonly name: LocalizedText;
  readonly reason: 'differs' | 'unknown';
}

/**
 * Was beim Einfügen entsteht (für den Dialog). `insertMacro` benutzt denselben Plan, deshalb stimmen die gezeigten
 * Kennzeichen, solange sich das Projekt nicht ändert.
 */
export interface MacroInsertPlan {
  readonly devices: readonly {
    readonly sourceDeviceId: EntityId;
    readonly sourceCode: string;
    readonly designation: string;
    readonly kind: 'device' | 'terminalStrip' | 'connector' | 'cable' | 'plcModule';
    /** `new`: Auto-BMK; `target`: gewählt; `sameDesignation`: vorhandene Leiste gleichen Kennzeichens. */
    readonly action: 'new' | 'target' | 'sameDesignation';
  }[];
  /**
   * `renamed`: im Makro paarweise vorhanden und im Projekt schon vergeben → neue Bezeichnung für alle Stellen des
   * Makros. `joins`: im Makro nur einmal vorhanden, verbindet sich mit dem Projekt.
   */
  readonly continuations: readonly {
    readonly name: string;
    readonly insertedName: string;
    readonly action: 'new' | 'renamed' | 'joins';
  }[];
  /** `typeConflict`: Das vorhandene Potenzial gleichen Namens ist von anderer Art. */
  readonly potentials: readonly {
    readonly name: string;
    readonly action: 'new' | 'existing';
    readonly typeConflict?: { readonly inserted: PotentialType; readonly existing: PotentialType };
  }[];
  readonly ownSymbols: readonly OwnSymbolNotice[];
  /** Artikel, die im Projekt mit anderen Daten vorhanden sind; die Projektkopie bleibt. */
  readonly articleConflicts: readonly EntityId[];
}

/**
 * core `macro/insert.ts`. Regeln über das gewöhnliche Einfügen (`renumber`) hinaus:
 * - Kabel bekommen immer ein neues Kennzeichen, die Aderzuordnung der Leitungen folgt auf die neuen Adern.
 * - Leisten gleichen Kennzeichens werden erweitert (wie bisher), Brücken und Klemmentypen mitgenommen.
 * - Verbinder nach `MacroInsertPlan.continuations`.
 * - Leitungsnummern bleiben leer und werden mit „Leitungen nummerieren“ vergeben.
 * Ein ChangeSet, ein Undo-Schritt. Falsche Seitenart → `representationNotAllowed` bzw. `notOnThisPageKind`.
 */
export type PlanMacroInsert = (
  state: DocumentState,
  macro: Macro,
  options: InsertMacroOptions,
) => EcadResult<MacroInsertPlan>;
export type InsertMacro = (macro: Macro, options: InsertMacroOptions) => Command;

// ---------------------------------------------------------------------------
// Bibliothek (Main, `<userData>/macros/`, je Makro eine Datei `<id>.ecadmacro.json`)
// ---------------------------------------------------------------------------

export interface MacroSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: string;
  readonly keywords: readonly string[];
  readonly discipline: PageDiscipline;
  readonly objectCount: number;
  readonly placeholderCount: number;
  readonly valueSetNames: readonly string[];
}

export interface MacroLibraryListing {
  readonly macros: readonly MacroSummary[];
  /** Nicht lesbare Dateien; sie bleiben liegen und erscheinen mit Grund. */
  readonly invalidFiles: readonly { readonly fileName: string; readonly reason: string }[];
}

/** Einfügen aus der Bibliothek: ein Makro mit 200 Objekten in ein Projekt mit 500 Seiten. */
export const MacroBudget = {
  insertMs: 100,
  previewMs: 50,
  listFiles: 1_000,
  listMs: 1_500,
} as const;
