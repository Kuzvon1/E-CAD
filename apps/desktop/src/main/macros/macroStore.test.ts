import { mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync } from 'node:fs';
import type * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ecadError, err } from '@ecad/core';
import { MacroLimits, type IoWorkerClient } from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';
import { bytesOf, library, logger, macro } from '../../../test/macroFixtures';
import { createMacroStore, ListPoolThreshold, macroFileSuffix } from './macroStore';

// Nur `rename` ist ersetzbar, um einen Abbruch beim Speichern nachzustellen.
const failRename = vi.hoisted(() => ({ on: false }));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof fs>();
  return {
    ...real,
    rename: (from: string, to: string) =>
      failRename.on ? Promise.reject(new Error('abort')) : real.rename(from, to),
  };
});

const listed = async (store: ReturnType<typeof library>['store']) => {
  const result = await store.list();
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
};
const reasonOfResult = (r: { ok: boolean; error?: { params?: Record<string, unknown> } }) =>
  r.ok ? 'ok' : r.error?.params?.['reason'];

describe('Makrobibliothek', () => {
  it('ist ohne Ordner leer und legt ihn erst beim Speichern an', async () => {
    const lib = library();
    expect(await listed(lib.store)).toEqual({ macros: [], invalidFiles: [] });
    const m = macro();
    expect(await lib.store.save(m)).toEqual({ ok: true, value: null });
    expect(readdirSync(lib.dir)).toEqual([`${m.id}${macroFileSuffix}`]);
    expect((await listed(lib.store)).macros).toEqual([
      {
        id: m.id,
        name: m.name,
        description: m.description,
        category: 'Antriebe',
        keywords: ['motor', 'direktstart'],
        discipline: 'electrical',
        objectCount: 47,
        placeholderCount: 4,
        valueSetNames: ['0,75 kW', '2,2 kW', '4 kW'],
      },
    ]);
    expect(await lib.store.get(m.id)).toEqual({ ok: true, value: m });
  });

  it('bleibt mit beschädigten, übergroßen, fremden und verknüpften Dateien benutzbar', async () => {
    const lib = library();
    const good = macro();
    lib.putMacro(good);
    lib.put('kaputt.ecadmacro.json', '{');
    lib.put('gross.ecadmacro.json', Buffer.alloc(MacroLimits.fileMaxBytes + 1, 0x20));
    lib.put('fremd.ecadmacro.json', '{"name":"x"}');
    lib.put('notiz.txt', 'egal');
    lib.put('.temp.ecadmacro.json', '{');
    const outside = join(lib.root, 'aussen');
    mkdirSync(outside);
    symlinkSync(outside, join(lib.dir, 'link.ecadmacro.json'), 'junction');
    const { macros, invalidFiles } = await listed(lib.store);
    expect(macros.map((m) => m.id)).toEqual([good.id]);
    expect(invalidFiles).toEqual([
      { fileName: 'fremd.ecadmacro.json', reason: 'macroInvalid' },
      { fileName: 'gross.ecadmacro.json', reason: 'macroTooLarge' },
      { fileName: 'kaputt.ecadmacro.json', reason: 'macroInvalid' },
      { fileName: 'link.ecadmacro.json', reason: 'macroFileLink' },
    ]);
  });

  it('führt bei doppelter ID die zweite Datei unter invalidFiles', async () => {
    const lib = library();
    const m = macro({ name: 'Original' });
    lib.putMacro({ ...m, name: 'Kopie' }, 'aaa.ecadmacro.json');
    lib.putMacro(m);
    const { macros, invalidFiles } = await listed(lib.store);
    expect(macros.map((x) => x.name)).toEqual(['Original']);
    expect(invalidFiles).toEqual([{ fileName: 'aaa.ecadmacro.json', reason: 'macroDuplicateId' }]);
  });

  it('ersetzt bei gleicher ID die vorhandene Datei, auch unter anderem Namen', async () => {
    const lib = library();
    const m = macro();
    lib.putMacro(m, 'weitergegeben.ecadmacro.json');
    await lib.store.save({ ...m, name: 'Neu' });
    expect(readdirSync(lib.dir)).toEqual(['weitergegeben.ecadmacro.json']);
    expect((await listed(lib.store)).macros[0]?.name).toBe('Neu');
  });

  it('überschreibt nie eine Datei, die sie nicht lesen kann oder die ein anderes Makro trägt', async () => {
    const lib = library();
    const m = macro();
    const other = macro({ name: 'Anderes' });
    const newer = '{"format":"ecad-studio.macro","formatVersion":9}';
    lib.put(`${m.id}${macroFileSuffix}`, newer);
    lib.putMacro(other, `${m.id}_2${macroFileSuffix}`);
    await lib.store.save(m);
    expect(readFileSync(join(lib.dir, `${m.id}${macroFileSuffix}`), 'utf8')).toBe(newer);
    expect(readdirSync(lib.dir)).toContain(`${m.id}_3${macroFileSuffix}`);
    expect((await listed(lib.store)).macros).toHaveLength(2);
  });

  it('bemerkt Änderungen von außen vor dem Überschreiben', async () => {
    const lib = library();
    const m = macro();
    await lib.store.save(m);
    const other = macro({ name: 'Von außen hineinkopiert' });
    const path = lib.putMacro(other, `${m.id}${macroFileSuffix}`);
    await lib.store.save({ ...m, name: 'Neu' });
    expect(readFileSync(path)).toEqual(bytesOf(other));
  });

  it('prüft auch beim Speichern und schreibt Ungültiges nicht', async () => {
    const lib = library();
    const bad = [
      macro({ id: '../../x' }),
      macro({ name: '' }),
      macro({ keywords: [1 as unknown as string] }),
    ];
    for (const m of bad) expect(reasonOfResult(await lib.store.save(m))).toBe('macroInvalid');
    const huge = macro({ description: 'x'.repeat(MacroLimits.fileMaxBytes) });
    expect(reasonOfResult(await lib.store.save(huge))).toBe('macroTooLarge');
    expect((await listed(lib.store)).macros).toEqual([]);
  });

  it('lässt bei einem Abbruch die alte Fassung stehen', async () => {
    const lib = library();
    const m = macro();
    await lib.store.save(m);
    failRename.on = true;
    const result = await lib.store.save({ ...m, name: 'Neu' });
    failRename.on = false;
    expect(reasonOfResult(result)).toBe('macroWrite');
    expect(readdirSync(lib.dir)).toEqual([`${m.id}${macroFileSuffix}`]);
    expect(readFileSync(join(lib.dir, `${m.id}${macroFileSuffix}`))).toEqual(bytesOf(m));
  });

  it('liest nur geänderte Dateien neu', async () => {
    const lib = library();
    const a = macro();
    const b = macro();
    const pathA = lib.putMacro(a);
    lib.putMacro(b);
    const run = vi.spyOn(lib.io, 'run');
    await listed(lib.store);
    expect(run).toHaveBeenCalledTimes(2);
    await listed(lib.store);
    expect(run).toHaveBeenCalledTimes(2);
    utimesSync(pathA, new Date(), new Date(Date.now() + 5_000));
    await listed(lib.store);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('gibt beim Ausfall des Workers nur der schuldigen Datei die Schuld', async () => {
    const lib = library();
    const good = [macro(), macro(), macro()];
    for (const m of good) lib.putMacro(m);
    lib.put('boese.ecadmacro.json', 'BOMB');
    let dead = false;
    const io: IoWorkerClient = {
      dispose: () => Promise.resolve(),
      async run(task, input) {
        const bytes = (input as { bytes: Uint8Array }).bytes;
        await Promise.resolve();
        if (Buffer.from(bytes).toString() === 'BOMB') dead = true;
        // Wie der Client: alle wartenden Aufträge scheitern mit.
        if (dead) {
          setImmediate(() => (dead = false));
          return err(ecadError('INTERNAL', { reason: 'workerFailed' }));
        }
        return lib.io.run(task, input);
      },
    };
    const store = createMacroStore({ dir: lib.dir, io, trash: () => Promise.resolve(), logger });
    const { macros, invalidFiles } = await listed(store);
    expect(macros).toHaveLength(3);
    expect(invalidFiles).toEqual([
      { fileName: 'boese.ecadmacro.json', reason: 'macroFileUnreadable' },
    ]);
  });

  it('löscht in den Papierkorb und nie endgültig', async () => {
    const lib = library();
    const m = macro();
    lib.putMacro(m);
    expect((await lib.store.remove(m.id)).ok).toBe(true);
    expect(lib.trashed).toEqual([join(lib.dir, `${m.id}${macroFileSuffix}`)]);
    expect(reasonOfResult(await lib.store.remove(m.id))).toBe('macroUnknown');
    expect(reasonOfResult(await lib.store.get(m.id))).toBe('macroUnknown');

    lib.putMacro(m);
    const failing = createMacroStore({
      dir: lib.dir,
      io: lib.io,
      trash: () => Promise.reject(new Error('no bin')),
      logger,
    });
    expect(reasonOfResult(await failing.remove(m.id))).toBe('macroDelete');
    expect(readdirSync(lib.dir)).toHaveLength(1);
  });

  it('prüft den Inhalt: fremde Seite, unbekannte Marke, offene Bindung, __proto__', async () => {
    const lib = library();
    const base = macro();
    const [first, ...rest] = base.content.objects;
    const second = rest[0];
    if (first === undefined || second === undefined) throw new Error('fixture too small');
    const foreignPage = {
      ...base,
      id: randomUUID(),
      content: { ...base.content, objects: [first, { ...second, pageId: randomUUID() }] },
    };
    const unknownMarker = { ...base, id: randomUUID(), placeholders: [], valueSets: [] };
    const unboundTarget = {
      ...base,
      id: randomUUID(),
      content: { ...base.content, objects: [first] },
    };
    const proto = bytesOf(macro())
      .toString()
      .replace('"anchor": {', '"anchor": { "__proto__": { "polluted": 1 },');
    lib.put('a.ecadmacro.json', bytesOf(foreignPage));
    lib.put('b.ecadmacro.json', bytesOf(unknownMarker));
    lib.put('c.ecadmacro.json', bytesOf(unboundTarget));
    lib.put('d.ecadmacro.json', proto);
    expect((await listed(lib.store)).invalidFiles.map((f) => f.reason)).toEqual([
      'macroInvalid',
      'macroUnknownPlaceholder',
      'macroInvalid',
      'macroInvalid',
    ]);
    expect(reasonOfResult(await lib.store.save(foreignPage))).toBe('macroInvalid');
    expect(reasonOfResult(await lib.store.save(unknownMarker))).toBe('macroUnknownPlaceholder');
    expect(reasonOfResult(await lib.store.save(unboundTarget))).toBe('macroInvalid');
  });

  it('verteilt erst viele neue Dateien auf die zusätzlichen Worker', async () => {
    const lib = library();
    const run = vi.spyOn(lib.io, 'run');
    const readers = [createInlineIoClient(), createInlineIoClient()];
    const spies = readers.map((reader) => vi.spyOn(reader, 'run'));
    const store = createMacroStore({
      dir: lib.dir,
      io: lib.io,
      listReaders: readers,
      trash: () => Promise.resolve(),
      logger,
    });
    for (let i = 0; i < ListPoolThreshold; i++) lib.putMacro(macro());
    await listed(store);
    expect(run).toHaveBeenCalledTimes(ListPoolThreshold);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();

    for (let i = 0; i <= ListPoolThreshold; i++) lib.putMacro(macro());
    expect((await listed(store)).macros).toHaveLength(2 * ListPoolThreshold + 1);
    expect(run).toHaveBeenCalledTimes(ListPoolThreshold);
    for (const spy of spies) expect(spy).toHaveBeenCalled();
    expect(spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0)).toBe(ListPoolThreshold + 1);
  });
});
