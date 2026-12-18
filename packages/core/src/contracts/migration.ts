/**
 * Migrationsframework für die Projektdatei (.ecad).
 *
 * Grundsätze (siehe docs/adr/0006-schema-und-migrationen.md):
 * - Versionen sind fortlaufende ganze Zahlen ab 1, lückenlos, nie wiederverwendet.
 * - Nur Vorwärtsmigrationen (`up`); es gibt kein `down`. Rückweg = Backup.
 * - Eine Migration ist verlustfrei: Daten werden umgebaut, nie verworfen.
 * - Jede Migration läuft in einer eigenen Transaktion zusammen mit dem Hochsetzen der Version.
 * - Migrationen laufen immer auf der Arbeitskopie, nie auf der Originaldatei.
 * - Eine einmal veröffentlichte Migration wird nie mehr geändert (Golden-Fixture-Test sichert das ab).
 */

/** SQL-Parameter, die SQLite direkt binden kann. */
export type SqlValue = string | number | bigint | null | Uint8Array;

/** Benannte (`:name`/`$name`/`@name`) oder positionelle (`?`) Parameter. */
export type SqlParams = readonly SqlValue[] | Readonly<Record<string, SqlValue>>;

/**
 * Minimaler, synchroner SQL-Zugriff für Migrationen. Bewusst kleiner als die Treiber-API,
 * damit Migrationen treiberunabhängig bleiben und in core typisiert werden können.
 * Läuft bereits innerhalb einer Transaktion – Migrationen dürfen KEIN BEGIN/COMMIT absetzen.
 */
export interface MigrationContext {
  /** Führt ein oder mehrere Statements ohne Parameter aus (DDL). */
  exec(sql: string): void;
  /** Führt ein Statement mit Parametern aus; liefert Anzahl geänderter Zeilen. */
  run(sql: string, params?: SqlParams): { readonly changes: number };
  /** Liest alle Zeilen. `Row` ist eine ungeprüfte Annahme des Aufrufers über die Spalten. */
  all<Row extends Record<string, SqlValue>>(sql: string, params?: SqlParams): Row[];
  /** Liest die erste Zeile oder `undefined`. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- bewusst: typisierte Zeile ohne Cast beim Aufrufer
  get<Row extends Record<string, SqlValue>>(sql: string, params?: SqlParams): Row | undefined;
  /** Zeitpunkt der Migration (ISO-8601 UTC), für deterministische Tests injizierbar. */
  readonly now: string;
  /** App-Version, die migriert. */
  readonly appVersion: string;
}

export interface Migration {
  /** Zielversion nach dieser Migration (1, 2, 3, …). */
  readonly version: number;
  /** Kurzname, snake_case, englisch, z. B. 'initial_schema'. */
  readonly name: string;
  /** Führt die Migration aus. Wirft bei Fehler → Transaktion wird zurückgerollt. */
  up(ctx: MigrationContext): void;
}

export interface AppliedMigration {
  readonly version: number;
  readonly name: string;
}

/** Bericht über eine beim Öffnen durchgeführte Migration. */
export interface MigrationReport {
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly applied: readonly AppliedMigration[];
}
