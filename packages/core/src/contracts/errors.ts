import type { Result } from './result';

/**
 * Fehlercodes, die über Paket- und Prozessgrenzen hinweg stabil sind.
 * Neue Codes nur ergänzen, nie umbenennen (Logs, Tests und i18n-Schlüssel hängen daran).
 */
export const ErrorCodes = [
  /** Anwender hat einen Dialog abgebrochen. Kein Fehler im eigentlichen Sinn, nicht als Fehler anzeigen. */
  'CANCELLED',
  /** Datei existiert nicht. */
  'FILE_NOT_FOUND',
  /** Keine Lese-/Schreibrechte oder Datei durch anderes Programm gesperrt. */
  'FILE_ACCESS_DENIED',
  /** Datei ist keine SQLite-Datei oder hat nicht die ECAD-application_id. */
  'NOT_AN_ECAD_FILE',
  /** SQLite meldet Beschädigung (integrity_check ≠ ok, malformed …). */
  'FILE_CORRUPT',
  /** Schemaversion der Datei ist neuer als die der App. Datei wird NICHT geöffnet (kein Datenverlust). */
  'SCHEMA_TOO_NEW',
  /** Eine Migration ist fehlgeschlagen; Arbeitskopie verworfen, Originaldatei unverändert. */
  'MIGRATION_FAILED',
  /** Zieldatei wurde seit dem Öffnen/letzten Speichern von außen verändert. */
  'FILE_CHANGED_EXTERNALLY',
  /** `save()` auf einem Projekt ohne Dateipfad (neu, nie gespeichert) – Aufrufer muss `saveAs` nutzen. */
  'NO_FILE_PATH',
  /** Schreiben/Umbenennen beim Speichern fehlgeschlagen; Zieldatei unverändert. */
  'SAVE_FAILED',
  /** Kein Projekt geöffnet bzw. Sitzung bereits geschlossen. */
  'NO_PROJECT_OPEN',
  /** Eingabe (z. B. IPC-Payload) ungültig. */
  'VALIDATION_FAILED',
  /** Unerwarteter Fehler; Details nur im Log. */
  'INTERNAL',
  /** M1: Dokumentstand von Renderer und Arbeitskopie weicht ab (Sitzung/Revision); Renderer lädt neu. */
  'REVISION_CONFLICT',
  /** M1: Änderung verletzt Modellregeln (Referenz, Wertebereich, gesperrter Layer, Mitgeliefertes löschen). */
  'INVALID_DOCUMENT_CHANGE',
  /** M1: Schriftfeld-Vorlagendatei ist ungültig oder hat ein unbekanntes Format. */
  'INVALID_TEMPLATE_FILE',
  /**
   * M2: Begleitdatei (`-wal`/`-shm`/`-journal`) neben der Zieldatei konnte beim Speichern nicht beiseite
   * geschafft werden; Zieldatei unverändert. Bisher `SAVE_FAILED` mit `params.reason`.
   */
  'STALE_COMPANION_FILE',
  /** M2: Datei enthält fremde Schemaobjekte (Trigger, Views …) und wird nicht geöffnet. Bisher `FILE_CORRUPT` mit `params.reason`. */
  'UNEXPECTED_SCHEMA_OBJECT',
  /** M2: Symbolbibliotheksdatei ist ungültig, zu groß oder hat ein unbekanntes Format (`params.reason`). */
  'INVALID_SYMBOL_LIBRARY',
] as const;

export type ErrorCode = (typeof ErrorCodes)[number];

/** Werte, die in Fehlermeldungen interpoliert werden dürfen (serialisierbar). */
export type ErrorParams = Readonly<Record<string, string | number | boolean>>;

/**
 * Serialisierbarer Fehler. Wird über IPC an den Renderer gereicht.
 *
 * - `code`: maschinenlesbar, stabil.
 * - `messageKey`: i18n-Schlüssel für die Anzeige, Konvention `errors.<CODE>` (z. B. `errors.FILE_NOT_FOUND`).
 * - `params`: Platzhalterwerte für die Übersetzung (z. B. `{ fileVersion: 5, appVersion: 3 }`).
 * - `detail`: technischer Text für Log/Diagnose (englisch), NICHT für die UI. Enthält keine Secrets.
 */
export interface EcadError {
  readonly code: ErrorCode;
  readonly messageKey: string;
  readonly params?: ErrorParams;
  readonly detail?: string;
}

/** Kurzform für Ergebnisse mit EcadError. */
export type EcadResult<T> = Result<T, EcadError>;
