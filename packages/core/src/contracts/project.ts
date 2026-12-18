/**
 * Projekt-Metadaten (M0). Wird in M1 um Struktur, Seiten usw. erweitert –
 * diese kommen in eigene Contracts, ProjectInfo bleibt die Kopfzeile des Projekts.
 */

/** Unterstützte Sprachen der Oberfläche. Deutsch ist Standard. */
export const SupportedLanguages = ['de', 'en'] as const;
export type Language = (typeof SupportedLanguages)[number];
export const DefaultLanguage: Language = 'de';

/** Grenzen für Eingaben; gelten für Validierung in Main und Prüfung in db. */
export const ProjectInfoLimits = {
  nameMaxLength: 200,
  descriptionMaxLength: 4000,
} as const;

export interface ProjectInfo {
  /** Stabile Projekt-ID (UUID v4), wird bei „Neu“ erzeugt und bleibt bei „Speichern unter“ erhalten. */
  readonly projectId: string;
  /** Projektname (1..nameMaxLength Zeichen, getrimmt). */
  readonly name: string;
  /** Freitext-Beschreibung (0..descriptionMaxLength Zeichen). */
  readonly description: string;
  /** ISO-8601 UTC, Zeitpunkt der Anlage. */
  readonly createdAt: string;
  /** ISO-8601 UTC, Zeitpunkt der letzten inhaltlichen Änderung (nicht des Speicherns). */
  readonly modifiedAt: string;
  /** App-Version, mit der das Projekt angelegt wurde (z. B. '0.0.0'). */
  readonly createdWithAppVersion: string;
}

/** Änderbare Felder von ProjectInfo. Nur gesetzte Felder werden geändert. */
export interface ProjectInfoPatch {
  readonly name?: string;
  readonly description?: string;
}

/** Eingaben für „Neues Projekt“. Ohne Name wird ein i18n-Standardname vom Aufrufer gesetzt. */
export interface NewProjectInput {
  readonly name: string;
  readonly description?: string;
}
