import type { ChangeSet, EntityKind } from './changes';
import type { Command } from './commands';
import type { DocumentSnapshot, EntityId } from './document';
import type { EcadResult } from './errors';
import type { ExchangeState, RevisionFieldChange, RevisionSubject } from './revision';

/**
 * Zusammenführen zweier Bearbeitungsstände (M10, core `src/merge`). Entscheidung:
 * docs/adr/0061-zusammenfuehren-statt-seitensperren.md.
 *
 * Drei Stände: `base` (gemeinsamer Ausgangsstand), `ours` (offenes Projekt), `theirs` (Stand des Kollegen).
 * 1. Gleichsetzen: beiderseits neu Angelegtes mit gleichem natürlichem Schlüssel (`MergeNaturalKeys`) erhält eine
 *    ID; Verweise aus `theirs` folgen.
 * 2. Vergleichen je Entität, bei `MergeFieldwiseKinds` je Feld. Nur einseitig oder gleich geändert → automatisch.
 * 3. Konflikte suchen: beiderseits geändert, gelöscht gegen geändert oder verwendet, eindeutige Werte doppelt.
 * 4. Nach allen Wahlen: Ergebnis mit `createDocumentState` prüfen, Unterschied zu `ours` als EIN Undo-Schritt.
 * Nichts wird ohne Wahl verworfen. Ohne `base` wird nicht zusammengeführt.
 */

/** Unabhängige Felder: Änderungen an verschiedenen Feldern sind kein Konflikt. Alle anderen Arten: ganze Entität. */
export const MergeFieldwiseKinds = [
  /** je Einstellungsgruppe */
  'settings',
  'page',
  'structureNode',
  'device',
  'article',
  /** `texts` je Sprache */
  'translation',
] as const;

/**
 * Natürliche Schlüssel zum Gleichsetzen neu angelegter Entitäten. Projektsymbole zusätzlich über `libraryId` und
 * `definition.key`. Gleicher Schlüssel, anderer Inhalt → `bothChanged`.
 */
export const MergeNaturalKeys = {
  structureNode: ['aspect', 'parentId', 'code'],
  potential: ['name'],
  terminalType: ['name'],
  cableType: ['name'],
  article: ['manufacturer', 'orderNumber'],
  reportTemplate: ['name'],
  busNetwork: ['name'],
  translation: ['scope', 'source'],
  customRule: ['name'],
  ruleException: ['key'],
} as const;

/**
 * - `bothChanged`: dieselbe Entität bzw. dasselbe Feld verschieden geändert
 * - `deletedChanged`: eine Seite hat gelöscht, die andere geändert oder neu verwendet
 * - `duplicate`: gleicher eindeutiger Wert an verschiedenen Dingen (Seitennummer, Kennzeichen, Steckplatz …)
 * - `rule`: Modellregel erst durch die Summe verletzt (z. B. fünf Leitungen an einem Knoten)
 */
export const MergeConflictKinds = ['bothChanged', 'deletedChanged', 'duplicate', 'rule'] as const;
export type MergeConflictKind = (typeof MergeConflictKinds)[number];

/**
 * `both` nur bei `duplicate`, wenn sich der zweite Wert neu vergeben lässt: Seitennummer, Kennzeichen, Revision
 * (nächster freier Wert), Namen von Station, Netzwerk oder Schrank (mit Zusatz).
 */
export const MergeChoices = ['ours', 'theirs', 'both'] as const;
export type MergeChoice = (typeof MergeChoices)[number];

export interface MergeEntityRef {
  readonly kind: EntityKind;
  readonly id: EntityId;
}

export interface MergeConflict {
  /** Stabil für dieselben drei Stände. */
  readonly id: string;
  readonly kind: MergeConflictKind;
  readonly subject: RevisionSubject;
  readonly designation: string;
  readonly pageIds: readonly EntityId[];
  /** Werte: `before` = eigener Stand, `after` = Stand des Kollegen. */
  readonly fields: readonly RevisionFieldChange[];
  /** Was beim Ausgangsstand dort stand, für die Anzeige; '' = nicht vorhanden. */
  readonly baseText: string;
  readonly choices: readonly MergeChoice[];
  /** Neuer Wert der zweiten Entität bei `both`, sonst `null`. */
  readonly bothPreview: string | null;
  readonly entities: readonly MergeEntityRef[];
  /**
   * Konflikte derselben Gruppe hängen über Verweise oder eindeutige Werte zusammen. Passen Einzelwahlen nicht
   * zusammen, ist die ganze Gruppe von einer Seite immer gültig.
   */
  readonly groupId: string;
}

/** Hinweise ohne Wahl. `reviewPage`: Beide haben auf der Seite gearbeitet, automatisch vereint, bitte ansehen. */
export const MergeNoticeCodes = [
  'reviewPage',
  'unified',
  'projectInfoDiffers',
  'releasedContentChanges',
] as const;
export type MergeNoticeCode = (typeof MergeNoticeCodes)[number];

export interface MergeNotice {
  readonly code: MergeNoticeCode;
  readonly designation: string;
  readonly pageId: EntityId | null;
}

export interface MergeInput {
  readonly base: DocumentSnapshot;
  readonly ours: DocumentSnapshot;
  readonly theirs: DocumentSnapshot;
}

export interface MergePlan {
  readonly input: MergeInput;
  readonly conflicts: readonly MergeConflict[];
  readonly notices: readonly MergeNotice[];
  /** Automatisch übernommene Änderungen von `theirs`, für die Übersicht. */
  readonly automaticCount: number;
}

/** core `planMerge`: rein, deterministisch. Ist ein Stand in sich ungültig → `VALIDATION_FAILED` `mergeInputInvalid`. */
export type PlanMerge = (input: MergeInput) => EcadResult<MergePlan>;

/**
 * core `resolveMerge`. Fehler `VALIDATION_FAILED`:
 * - `mergeUnresolved` mit `params.count`: nicht alle Konflikte gewählt
 * - `mergeGroupInvalid` mit `params.groupId`: Einzelwahlen passen nicht zusammen
 * Der Aufrufer ändert dabei nichts.
 */
export type ResolveMerge = (
  plan: MergePlan,
  choices: ReadonlyMap<string, MergeChoice>,
  generateId: () => EntityId,
) => EcadResult<MergeResult>;

export interface MergeResult {
  /** `ours` → Ergebnis. */
  readonly changeSet: ChangeSet;
  /** Stände freigegebener Revisionen, die aus `theirs` dazukommen und mitkopiert werden müssen. */
  readonly requiredChecksums: readonly string[];
}

/**
 * core `createMergeCommand`: ein Undo-Schritt samt Austauschstand `merged`. War das Projekt freigegeben und ändert
 * sich sein Inhalt, öffnet derselbe Schritt eine neue Revision. Prüft, dass das Dokument noch `ours` entspricht.
 */
export type CreateMergeCommand = (
  plan: MergePlan,
  result: MergeResult,
  state: Omit<ExchangeState, 'id' | 'sortIndex' | 'kind'>,
) => Command;

/** Ein Stand, der in beiden Dateien liegt, als möglicher Ausgangsstand. */
export interface MergeBaseCandidate {
  readonly checksum: string;
  /** Bezeichnung der Revision oder Notiz und Zeitpunkt des Austauschstands. */
  readonly label: string;
  readonly createdAt: string;
}

/**
 * core `findMergeBases`: gemeinsame Prüfsummen, neueste zuerst. `proposed` nur, wenn derselbe Stand in beiden
 * Dateien der jeweils neueste gemeinsame ist; sonst `null` und der Anwender wählt.
 */
export type FindMergeBases = (
  ours: DocumentSnapshot,
  theirs: DocumentSnapshot,
) => { readonly candidates: readonly MergeBaseCandidate[]; readonly proposed: string | null };

export const MergePerformanceBudget = {
  /** 500 Seiten, 76 500 Objekte, je Seite 1 % geändert, 200 Konflikte. */
  planMs: 4_000,
  resolveMs: 3_000,
} as const;
