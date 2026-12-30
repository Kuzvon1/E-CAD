/** M15 T5 Abnahme 5 und 9: eigene Symbolbibliotheken im Benutzerordner (ADR 0097), nur im Temp-Ordner des Laufs. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { OutputBudget, type SymbolLibraryFile } from '@ecad/core/contracts';
import { builtinLibraries } from '@ecad/symbols';
import { afterAll, describe, expect, it } from 'vitest';
import { createLibraryStore, libraryFileName } from '../src/main/libraries/libraryStore';
import { createInlineIoClient } from './fakes/inlineIoClient';
import { logger, reasonOf, value } from './m15MainHelpers';

const root = mkdtempSync(join(tmpdir(), 'ecad-lib-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function firstBuiltin(): SymbolLibraryFile {
  const [first] = builtinLibraries;
  if (first === undefined) throw new Error('no builtin library');
  return first;
}
const template = firstBuiltin();
const sample = (libraryId: string, version = '1.0.0', symbols = 1): SymbolLibraryFile => ({
  ...template,
  libraryId,
  version,
  categories: template.categories,
  symbols: template.symbols.slice(0, symbols),
});
const text = (file: SymbolLibraryFile) => `${JSON.stringify(file, null, 2)}\n`;

function setup(options: { rename?: () => Promise<void>; trashFails?: boolean } = {}) {
  const base = mkdtempSync(join(root, 'u-'));
  const dir = join(base, 'symbol-libraries');
  const bin = join(base, 'bin');
  mkdirSync(dir);
  mkdirSync(bin);
  let picked: string | null = null;
  const create = () =>
    createLibraryStore({
      dir,
      io: createInlineIoClient(),
      dialogs: { pickSymbolLibraryImportPath: () => Promise.resolve(picked) },
      trash: (path) => {
        if (options.trashFails === true) return Promise.reject(new Error('no bin'));
        renameSync(path, join(bin, basename(path)));
        return Promise.resolve();
      },
      ...(options.rename === undefined ? {} : { rename: options.rename }),
      logger,
    });
  return {
    base,
    dir,
    bin,
    create,
    store: create(),
    put: (name: string, content: string | Uint8Array) => {
      writeFileSync(join(dir, name), content);
    },
    pick: (file: SymbolLibraryFile) => {
      picked = join(base, 'picked.ecadlib.json');
      writeFileSync(picked, text(file));
    },
  };
}

describe('Bibliotheksordner', () => {
  it('speichern, Neustart, lesen, entfernen in den Papierkorb', async () => {
    const t = setup();
    const file = sample('user.eins');
    const { checksum } = value(await t.store.store(file, null));
    const again = t.create();
    const listing = value(await again.list());
    expect(listing.invalidFiles).toEqual([]);
    expect(listing.libraries).toMatchObject([
      { libraryId: 'user.eins', version: '1.0.0', symbolCount: 1, builtin: false, checksum },
    ]);
    expect(value(await again.get('user.eins'))).toEqual(file);
    value(await again.remove('user.eins'));
    expect(readdirSync(t.dir)).toEqual([]);
    expect(readdirSync(t.bin)).toEqual(['user.eins.ecadlib.json']);
    expect(reasonOf(await again.get('user.eins'))).toBe('libraryUnknown');
  });

  it('beschädigt, Verknüpfung, mitgeliefert, reserviert, doppelt: übersprungen und liegen gelassen', async () => {
    const t = setup();
    t.put('kaputt.ecadlib.json', '{');
    t.put('leer.ecadlib.json', '{}');
    t.put('tief.ecadlib.json', '['.repeat(100_000));
    t.put('latin.ecadlib.json', new Uint8Array([0x22, 0xe4, 0x22]));
    t.put('fremd.ecadlib.json', text(sample(template.libraryId)));
    t.put('projekt.ecadlib.json', text(sample('project')));
    t.put('user.doppelt.ecadlib.json', text(sample('user.doppelt', '2.0.0')));
    t.put('a-kopie.ecadlib.json', text(sample('user.doppelt', '9.0.0')));
    const elsewhere = join(t.base, 'anderswo');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(t.dir, 'link.ecadlib.json'), 'junction');
    const listing = value(await t.store.list());
    expect(listing.libraries.map((l) => [l.libraryId, l.version])).toEqual([
      ['user.doppelt', '2.0.0'],
    ]);
    expect(Object.fromEntries(listing.invalidFiles.map((f) => [f.fileName, f.reason]))).toEqual({
      'a-kopie.ecadlib.json': 'libraryDuplicate',
      'fremd.ecadlib.json': 'builtinId',
      'kaputt.ecadlib.json': 'notJson',
      'latin.ecadlib.json': 'notJson',
      'leer.ecadlib.json': 'libraryInvalid',
      'link.ecadlib.json': 'libraryFileLink',
      'projekt.ecadlib.json': 'reservedId',
      'tief.ecadlib.json': 'notJson',
    });
    expect(readdirSync(t.dir)).toHaveLength(9);
    expect(reasonOf(await t.store.store(sample(template.libraryId), null))).toBe('builtinId');
  });

  it('Gerätenamen von Windows bekommen einen Unterstrich', async () => {
    const t = setup();
    expect(libraryFileName('con')).toBe('_con.ecadlib.json');
    expect(libraryFileName('nul.x')).toBe('_nul.x.ecadlib.json');
    value(await t.store.store(sample('con'), null));
    expect(existsSync(join(t.dir, '_con.ecadlib.json'))).toBe(true);
    expect(value(await t.create().list()).libraries[0]?.libraryId).toBe('con');
  });

  it('alle fünf Fälle beim Auswählen; die alte Fassung geht beim Ersetzen in den Papierkorb', async () => {
    const t = setup();
    t.pick(sample('user.v', '1.0.0'));
    const first = value(await t.store.pick());
    expect(first).toMatchObject({ replaces: 'new', currentVersion: null, currentChecksum: null });
    const { checksum } = value(await t.store.store(first.file, null));
    for (const [file, replaces] of [
      [sample('user.v', '1.0.0'), 'same'],
      [sample('user.v', '1.0.10'), 'newer'],
      [sample('user.v', '0.9.9'), 'older'],
      [sample('user.v', '1.0.0', 2), 'sameVersionDifferent'],
    ] as const) {
      t.pick(file);
      expect(value(await t.store.pick())).toMatchObject({
        replaces,
        currentVersion: '1.0.0',
        currentChecksum: checksum,
      });
    }
    value(await t.store.store(sample('user.v', '1.0.1'), checksum));
    expect(readdirSync(t.dir)).toEqual(['user.v.ecadlib.json']);
    expect(readdirSync(t.bin)).toEqual(['user.v.ecadlib.json.1.0.0.old']);
  });

  it('inzwischen geändert: nichts geschrieben', async () => {
    const t = setup();
    const { checksum } = value(await t.store.store(sample('user.v'), null));
    t.put('user.v.ecadlib.json', text(sample('user.v', '3.0.0')));
    const before = readFileSync(join(t.dir, 'user.v.ecadlib.json'));
    expect(reasonOf(await t.store.store(sample('user.v', '1.0.1'), checksum))).toBe(
      'libraryChanged',
    );
    // Auch „es gab keine Datei“ gilt nicht mehr.
    expect(reasonOf(await t.store.store(sample('user.v', '1.0.1'), null))).toBe('libraryChanged');
    expect(readFileSync(join(t.dir, 'user.v.ecadlib.json'))).toEqual(before);
    expect(readdirSync(t.bin)).toEqual([]);
  });

  it('Abbruch beim Schreiben und fehlender Papierkorb lassen die alte Fassung stehen', async () => {
    for (const failure of [
      { rename: () => Promise.reject(new Error('power off')), reason: 'libraryWrite' },
      { trashFails: true, reason: 'libraryDelete' },
    ]) {
      const t = setup(failure);
      const old = text(sample('user.v'));
      t.put('user.v.ecadlib.json', old);
      const { libraries } = value(await t.store.list());
      const checksum = libraries[0]?.checksum ?? '';
      expect(reasonOf(await t.store.store(sample('user.v', '2.0.0'), checksum))).toBe(
        failure.reason,
      );
      expect(readFileSync(join(t.dir, 'user.v.ecadlib.json'), 'utf8')).toBe(old);
      expect(readdirSync(t.dir)).toEqual(['user.v.ecadlib.json']);
    }
  });

  it('20 Bibliotheken zu 1 MB innerhalb des Budgets', async () => {
    const t = setup();
    const symbols = template.symbols;
    const one = JSON.stringify(sample('user.p', '1.0.0', symbols.length));
    // Kompakt geschrieben wie fremde Dateien; bis rund 1 MB mit weiteren Symbolen.
    const filler = Math.ceil((1024 * 1024) / (one.length / symbols.length));
    const many = Array.from({ length: filler }, (_, i) => {
      const symbol = symbols[i % symbols.length];
      return { ...symbol, key: `k${String(i)}` };
    });
    let bytes = 0;
    for (let n = 0; n < 20; n++) {
      const content = JSON.stringify({ ...sample(`user.p${String(n)}`), symbols: many });
      bytes += content.length;
      t.put(`user.p${String(n)}.ecadlib.json`, content);
    }
    const started = performance.now();
    const listing = value(await t.store.list());
    const ms = performance.now() - started;
    expect(listing.invalidFiles).toEqual([]);
    expect(listing.libraries).toHaveLength(20);
    process.stdout.write(
      `loadLibrariesMs ${ms.toFixed(0)} (${(bytes / 1e6).toFixed(1)} MB, ${String(filler)} Symbole je Datei)\n`,
    );
    // Weite Grenze: Der Gesamtlauf teilt sich den Rechner. Das Budget selbst steht in der Meldung oben.
    expect(ms).toBeLessThanOrEqual(OutputBudget.loadLibrariesMs * 3);
  });
});

describe('beim Auflisten geprüfter Inhalt', () => {
  function counting(retain?: { ms: number; maxBytes: number }) {
    const t = setup();
    const inline = createInlineIoClient();
    let checks = 0;
    const store = createLibraryStore({
      dir: t.dir,
      io: {
        ...inline,
        run: (...args: Parameters<typeof inline.run>) => {
          checks++;
          return inline.run(...args);
        },
      } as typeof inline,
      dialogs: { pickSymbolLibraryImportPath: () => Promise.resolve(null) },
      trash: () => Promise.resolve(),
      ...(retain === undefined ? {} : { retain }),
      logger,
    });
    const name = libraryFileName('user.eins');
    t.put(name, text(sample('user.eins')));
    return { store, path: join(t.dir, name), put: t.put, name, checks: () => checks };
  }

  it('gilt für den ersten Abruf und ist danach freigegeben', async () => {
    const t = counting();
    value(await t.store.list());
    expect(t.checks()).toBe(1);
    expect(value(await t.store.get('user.eins')).libraryId).toBe('user.eins');
    expect(t.checks()).toBe(1);
    value(await t.store.get('user.eins'));
    expect(t.checks()).toBe(2);
  });

  it('gilt nicht für eine geänderte Datei, auch bei gleicher Größe und Zeit', async () => {
    const t = counting();
    // Runde Zeit: Sie lässt sich genau wiederherstellen.
    const time = new Date('2026-01-01T00:00:00Z');
    utimesSync(t.path, time, time);
    value(await t.store.list());
    const { size } = statSync(t.path);
    t.put(t.name, text(sample('user.eins', '1.0.1')));
    utimesSync(t.path, time, time);
    expect(statSync(t.path).size).toBe(size);
    expect(value(await t.store.get('user.eins')).version).toBe('1.0.1');
    expect(t.checks()).toBe(2);
  });

  it('verfällt ohne Abruf und hält die Obergrenze ein', async () => {
    const expired = counting({ ms: 10, maxBytes: 1024 * 1024 });
    value(await expired.store.list());
    await new Promise((resolve) => setTimeout(resolve, 50));
    value(await expired.store.get('user.eins'));
    expect(expired.checks()).toBe(2);
    const full = counting({ ms: 60_000, maxBytes: 10 });
    value(await full.store.list());
    value(await full.store.get('user.eins'));
    expect(full.checks()).toBe(2);
  });
});
