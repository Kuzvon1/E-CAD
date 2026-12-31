/** M15-Review G6: falsche Maße oder falsches Format einer Zeile werden auch bei gleichen Bytes berichtigt. */
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { samplePng } from '@ecad/core/test-support';
import { getImages, putImages } from '../src/images';
import { images } from '../src/migrations/0013_images';

const asset = samplePng(1, 40, 20);

function fresh(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  images.up({
    exec: (sql: string) => {
      db.exec(sql);
    },
  } as Parameters<typeof images.up>[0]);
  return db;
}

describe('beschädigte Bildzeile', () => {
  it.each([["format = 'jpeg'"], ['pixel_width = 4000'], ['pixel_height = 1']])(
    '%s wird berichtigt',
    (damage) => {
      const db = fresh();
      expect(putImages(db, [asset]).ok).toBe(true);
      db.exec(`UPDATE image_blob SET ${damage}`);
      expect(putImages(db, [asset]).ok).toBe(true);
      const read = getImages(db, [asset.ref.hash]);
      expect(read.ok && read.value[0]?.ref).toEqual(asset.ref);
      db.close();
    },
  );
});
