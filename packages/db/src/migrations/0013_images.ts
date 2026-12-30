import type { Migration } from '@ecad/core';

/**
 * Migration 13 `images` (ADR 0095). NIE ändern: sie ist durch die Golden-Fixtures `schema-v12.ecad` (Migration) und
 * `schema-v13.ecad` (Endzustand) abgesichert.
 *
 * Nur zwei neue Tabellen, keine vorhandene Zeile ändert sich. `revision_state_image` hat bewusst keinen
 * Fremdschlüssel auf Bilder: Ein fehlendes Bild darf das Ablegen eines Stands nicht verhindern.
 */
export const images: Migration = {
  version: 13,
  name: 'images',
  up(ctx) {
    ctx.exec(`
      CREATE TABLE image_blob (
        hash         TEXT PRIMARY KEY,
        format       TEXT NOT NULL CHECK (format IN ('png','jpeg')),
        pixel_width  INTEGER NOT NULL,
        pixel_height INTEGER NOT NULL,
        data         BLOB NOT NULL
      ) STRICT;
      CREATE TABLE revision_state_image (
        state_checksum TEXT NOT NULL REFERENCES revision_state(checksum) ON DELETE CASCADE,
        image_hash     TEXT NOT NULL,
        PRIMARY KEY (state_checksum, image_hash)
      ) STRICT;
    `);
  },
};
