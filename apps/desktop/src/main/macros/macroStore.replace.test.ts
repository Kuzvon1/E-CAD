// M15-Review W1: Beim Ersetzen fehlt zu keinem Zeitpunkt eine gültige Datei.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type * as fs from 'node:fs/promises';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bytesOf, library, logger, macro } from '../../../test/macroFixtures';
import { createMacroStore, macroFileSuffix } from './macroStore';

const failRename = vi.hoisted(() => ({ on: false }));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof fs>();
  return {
    ...real,
    rename: (from: string, to: string) =>
      failRename.on ? Promise.reject(new Error('abort')) : real.rename(from, to),
  };
});

/** Bibliothek mit gespeichertem Makro und einem Papierkorb, der den Zustand dabei festhält. */
async function saved(fail = false) {
  const lib = library();
  const m = macro();
  const file = join(lib.dir, `${m.id}${macroFileSuffix}`);
  const seen: { isOriginal: boolean; originalPresent: boolean; trashed: Buffer }[] = [];
  const store = createMacroStore({
    dir: lib.dir,
    io: lib.io,
    logger,
    trash: async (path) => {
      if (fail) throw new Error('no bin');
      seen.push({
        isOriginal: path === file,
        originalPresent: existsSync(file),
        trashed: readFileSync(path),
      });
      await rm(path);
    },
  });
  await store.save(m);
  return { lib, m, file, store, seen };
}

describe('Makro ersetzen mit Papierkorb', () => {
  it('legt eine Kopie der alten Fassung in den Papierkorb, die Datei bleibt stehen', async () => {
    const { lib, m, file, store, seen } = await saved();
    const next = { ...m, name: 'Neu' };
    expect(await store.save(next, { trashPrevious: true })).toEqual({ ok: true, value: null });
    expect(seen).toEqual([{ isOriginal: false, originalPresent: true, trashed: bytesOf(m) }]);
    expect(readFileSync(file)).toEqual(bytesOf(next));
    expect(readdirSync(lib.dir)).toEqual([`${m.id}${macroFileSuffix}`]);
  });

  it('behält die alte Fassung, wenn das Schreiben der neuen scheitert', async () => {
    const { lib, m, file, store } = await saved();
    failRename.on = true;
    const result = await store.save({ ...m, name: 'Neu' }, { trashPrevious: true });
    failRename.on = false;
    expect(result).toMatchObject({ ok: false, error: { params: { reason: 'macroWrite' } } });
    expect(readFileSync(file)).toEqual(bytesOf(m));
    expect(readdirSync(lib.dir)).toEqual([`${m.id}${macroFileSuffix}`]);
  });

  it('behält die alte Fassung ohne Reste, wenn der Papierkorb scheitert', async () => {
    const { lib, m, file, store } = await saved(true);
    const result = await store.save({ ...m, name: 'Neu' }, { trashPrevious: true });
    expect(result).toMatchObject({ ok: false, error: { params: { reason: 'macroDelete' } } });
    expect(readFileSync(file)).toEqual(bytesOf(m));
    expect(readdirSync(lib.dir)).toEqual([`${m.id}${macroFileSuffix}`]);
  });

  it('zeigt Reste eines Abbruchs beim nächsten Einlesen nicht als Makro', async () => {
    const { lib, m, store } = await saved();
    lib.put(`${m.id}${macroFileSuffix}.old`, bytesOf(m));
    lib.put('.0b1c.tmp', '{');
    const listed = await store.list();
    expect(listed).toMatchObject({ ok: true, value: { invalidFiles: [] } });
    expect(listed.ok && listed.value.macros.map((x) => x.id)).toEqual([m.id]);
  });
});
