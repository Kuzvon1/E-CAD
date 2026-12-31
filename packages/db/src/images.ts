/**
 * Bilddaten in `image_blob` (M15, ADR 0094). Schlüssel ist die SHA-256-Prüfsumme; Daten ändern sich nie. db prüft
 * Schlüssel, Signatur und Grenzen; den Aufbau der Bilder prüft der Aufrufer (Worker).
 */
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  ImageLimits,
  checkImageRef,
  ecadError,
  err,
  ok,
  sniffImageFormat,
  type EcadResult,
  type ImageAsset,
  type ImageRef,
} from '@ecad/core';

const HashPattern = new RegExp(ImageLimits.hashPattern);

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const failed = (reason: string, detail: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, detail));

function assetProblem(asset: ImageAsset): string | null {
  const { ref, bytes } = asset;
  try {
    checkImageRef({ ...ref }, 'ref');
  } catch {
    return 'ref';
  }
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1) return 'bytes';
  if (bytes.byteLength > ImageLimits.maxStoredBytes) return 'size';
  if (sniffImageFormat(bytes) !== ref.format) return 'format';
  return sha256(bytes) === ref.hash ? null : 'hash';
}

/** Wiederholbar: Vorhandene Schlüssel bleiben; eine beschädigte Zeile wird durch die geprüften Daten ersetzt. */
export function putImages(db: DatabaseSync, assets: readonly ImageAsset[]): EcadResult<null> {
  const assetsInput: unknown = assets;
  if (!Array.isArray(assetsInput) || assets.length > ImageLimits.maxImages) {
    return failed('imageLimitReached', 'too many images');
  }
  for (const asset of assets) {
    const problem = assetProblem(asset);
    if (problem !== null) return failed('imageCorrupt', `invalid image ${problem}`);
  }
  if (assets.length === 0) return ok(null);
  const insert = db.prepare(
    `INSERT INTO image_blob (hash, format, pixel_width, pixel_height, data) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (hash) DO UPDATE SET
       format = excluded.format,
       pixel_width = excluded.pixel_width,
       pixel_height = excluded.pixel_height,
       data = excluded.data
     WHERE image_blob.data IS NOT excluded.data
       OR image_blob.format IS NOT excluded.format
       OR image_blob.pixel_width IS NOT excluded.pixel_width
       OR image_blob.pixel_height IS NOT excluded.pixel_height`,
  );
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const { ref, bytes } of assets) {
      insert.run(ref.hash, ref.format, ref.pixelWidth, ref.pixelHeight, bytes);
    }
    const sum = db
      .prepare('SELECT count(*) AS n, coalesce(sum(length(data)), 0) AS bytes FROM image_blob')
      .get();
    if (
      Number(sum?.['n']) > ImageLimits.maxImages ||
      Number(sum?.['bytes']) > ImageLimits.maxTotalBytes
    ) {
      db.exec('ROLLBACK');
      return failed('imageLimitReached', 'image store is full');
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return ok(null);
}

/** Reihenfolge wie `hashes`. Fehlt ein Bild oder passt es nicht zu seiner Prüfsumme: `imageMissing`. */
export function getImages(
  db: DatabaseSync,
  hashes: readonly string[],
): EcadResult<readonly ImageAsset[]> {
  const hashesInput: unknown = hashes;
  if (!Array.isArray(hashesInput) || hashes.length > ImageLimits.maxImages) {
    return failed('imageLimitReached', 'too many images requested');
  }
  const select = db.prepare(
    `SELECT format, pixel_width, pixel_height, data FROM image_blob
     WHERE hash = ? AND length(data) <= ?`,
  );
  const out: ImageAsset[] = [];
  for (const hash of hashes) {
    if (typeof hash !== 'string' || !HashPattern.test(hash)) {
      return failed('imageMissing', 'invalid image hash');
    }
    const row = select.get(hash, ImageLimits.maxStoredBytes);
    const data = row?.['data'];
    if (!(data instanceof Uint8Array) || sha256(data) !== hash) {
      return failed('imageMissing', 'image not found');
    }
    const ref = {
      hash,
      format: row?.['format'] as ImageRef['format'],
      pixelWidth: Number(row?.['pixel_width']),
      pixelHeight: Number(row?.['pixel_height']),
    };
    out.push({ ref, bytes: data });
  }
  return ok(out);
}

/** Verweise, zu denen keine passenden Daten liegen. */
export function missingImages(db: DatabaseSync, refs: readonly ImageRef[]): readonly ImageRef[] {
  if (refs.length === 0) return [];
  const select = db.prepare(
    'SELECT 1 FROM image_blob WHERE hash = ? AND format = ? AND pixel_width = ? AND pixel_height = ?',
  );
  return refs.filter(
    (r) => select.get(r.hash, r.format, r.pixelWidth, r.pixelHeight) === undefined,
  );
}

const hasTable = (db: DatabaseSync, name: string): boolean =>
  db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name) !==
  undefined;

/**
 * Entfernt Daten, die weder das Dokument noch ein abgelegter Revisionsstand nennt. NUR beim Öffnen aufrufen: Nur dann
 * ist der Undo-Verlauf sicher leer. Ohne die Tabelle (synthetische Migrationslisten in Tests) passiert nichts.
 * Ist das Dokument unlesbar, wirft die Abfrage und nichts wird gelöscht.
 */
export function removeUnusedImages(db: DatabaseSync): number {
  if (!hasTable(db, 'image_blob')) return 0;
  const result = db
    .prepare(
      `DELETE FROM image_blob WHERE hash NOT IN (
         SELECT h FROM (
           SELECT json_extract(data, '$.image.hash') AS h FROM page_object WHERE kind = 'image'
           UNION
           SELECT json_extract(g.value, '$.image.hash')
             FROM title_block_template AS t, json_each(t.definition, '$.titleBlock.graphics') AS g
             WHERE json_extract(g.value, '$.kind') = 'image'
           UNION
           SELECT image_hash FROM revision_state_image
         ) WHERE h IS NOT NULL
       )`,
    )
    .run();
  return Number(result.changes);
}
