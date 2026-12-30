/**
 * Abgelegte Stände in `revision_state` (ADR 0060, 0064). db prüft nur Form und Grenzen; Prüfsumme, Packen und
 * Inhalt prüft der Aufrufer (Worker). Gespeicherte Bytes werden nie verändert.
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  ArchivedStateLimits,
  ImageLimits,
  OldestProjectJsonDocumentVersion,
  ProjectJsonDocumentVersion,
  RevisionLimits,
  ecadError,
  err,
  ok,
  type ArchivedStateInfo,
  type EcadResult,
} from '@ecad/core';

const ChecksumPattern = new RegExp(RevisionLimits.checksumPattern);
const ImagePattern = new RegExp(ImageLimits.hashPattern);
const InstantPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;

const invalid = (reason: string, detail: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, detail));

/** Form und Grenzen einer Beschreibung; `null` = in Ordnung, sonst das beanstandete Feld. */
function infoProblem(info: ArchivedStateInfo): string | null {
  if (typeof info.checksum !== 'string' || !ChecksumPattern.test(info.checksum)) return 'checksum';
  if (
    !Number.isInteger(info.documentVersion) ||
    info.documentVersion < OldestProjectJsonDocumentVersion ||
    info.documentVersion > ProjectJsonDocumentVersion
  ) {
    return 'documentVersion';
  }
  if (typeof info.createdAt !== 'string' || !InstantPattern.test(info.createdAt)) {
    return 'createdAt';
  }
  if (info.byteLength < 1 || info.byteLength > ArchivedStateLimits.maxPackedBytes) {
    return 'byteLength';
  }
  return null;
}

/**
 * Legt den Stand ab. Eine vorhandene Zeile gleicher Prüfsumme mit anderen Bytes wird ersetzt: Sie kann beschädigt
 * sein, der neue Stand ist frisch gepackt. Ergebnis: ob geschrieben wurde.
 */
export function putState(
  db: DatabaseSync,
  info: ArchivedStateInfo,
  packed: Uint8Array,
  imageHashes: readonly string[] = [],
): EcadResult<boolean> {
  if (!(packed instanceof Uint8Array) || packed.byteLength !== info.byteLength) {
    return invalid('stateInvalid', 'packed data does not match byteLength');
  }
  const problem = infoProblem(info);
  if (problem !== null) return invalid('stateInvalid', `invalid state ${problem}`);
  const imageHashesInput: unknown = imageHashes;
  if (
    !Array.isArray(imageHashesInput) ||
    imageHashes.length > ImageLimits.maxImages ||
    !imageHashes.every((h) => typeof h === 'string' && ImagePattern.test(h))
  ) {
    return invalid('stateInvalid', 'invalid image hashes');
  }
  // Stand und Bildliste gehören zusammen: Ohne die Liste räumte das nächste Öffnen die Bilder ab.
  db.exec('BEGIN IMMEDIATE');
  try {
    const added = writeState(db, info, packed);
    if (imageHashes.length > 0) {
      const insert = db.prepare(
        'INSERT OR IGNORE INTO revision_state_image (state_checksum, image_hash) VALUES (?, ?)',
      );
      for (const hash of imageHashes) insert.run(info.checksum, hash);
    }
    db.exec('COMMIT');
    return ok(added);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function writeState(db: DatabaseSync, info: ArchivedStateInfo, packed: Uint8Array): boolean {
  const result = db
    .prepare(
      `INSERT INTO revision_state (checksum, document_version, created_at, data) VALUES (?, ?, ?, ?)
       ON CONFLICT (checksum) DO UPDATE SET
         document_version = excluded.document_version,
         created_at = excluded.created_at,
         data = excluded.data
       WHERE revision_state.data IS NOT excluded.data`,
    )
    .run(info.checksum, info.documentVersion, info.createdAt, packed);
  return Number(result.changes) > 0;
}

const InfoColumns = 'checksum, document_version, created_at, length(data) AS byte_length';

function rowToInfo(row: Readonly<Record<string, unknown>>): ArchivedStateInfo {
  return {
    checksum: String(row['checksum']),
    documentVersion: Number(row['document_version']),
    byteLength: Number(row['byte_length']),
    createdAt: String(row['created_at']),
  };
}

export function getState(
  db: DatabaseSync,
  checksum: string,
): EcadResult<{ readonly info: ArchivedStateInfo; readonly packed: Uint8Array }> {
  // Erst ohne Daten lesen: Eine übergroße Zeile wird gar nicht in den Speicher geholt.
  const row = db
    .prepare(`SELECT ${InfoColumns} FROM revision_state WHERE checksum = ?`)
    .get(checksum);
  if (row === undefined) return invalid('stateMissing', 'revision state not found');
  const info = rowToInfo(row);
  const problem = infoProblem(info);
  if (problem !== null) return invalid('stateInvalid', `stored state has invalid ${problem}`);
  const data = db.prepare('SELECT data FROM revision_state WHERE checksum = ?').get(checksum);
  const packed = data?.['data'];
  if (!(packed instanceof Uint8Array)) return invalid('stateInvalid', 'state data is not binary');
  return ok({ info, packed });
}

export function listStates(db: DatabaseSync): ArchivedStateInfo[] {
  return db
    .prepare(`SELECT ${InfoColumns} FROM revision_state ORDER BY created_at, checksum`)
    .all()
    .map(rowToInfo);
}

/**
 * Stände ohne verweisende Revision entfernen. Nur beim Öffnen aufrufen (leerer Undo-Verlauf). Ohne die Tabellen
 * (synthetische Migrationslisten in Tests) passiert nichts.
 */
export function removeOrphanStates(db: DatabaseSync): void {
  const known = db
    .prepare(
      "SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name IN ('revision', 'revision_state')",
    )
    .get();
  if (Number(known?.['n']) !== 2) return;
  db.exec(
    'DELETE FROM revision_state WHERE checksum NOT IN (SELECT state_checksum FROM revision WHERE state_checksum IS NOT NULL)',
  );
}
