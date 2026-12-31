import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bytesOf, library, logger, macro } from '../../../test/macroFixtures';
import { createMacroExchange, toMacroFileName, type MacroExchangeDialogs } from './macroExchange';
import { createMacroStore } from './macroStore';

function setup() {
  const lib = library();
  const dialogs = {
    pickMacroImportPaths: vi.fn<MacroExchangeDialogs['pickMacroImportPaths']>(),
    confirmMacroConflict: vi.fn<MacroExchangeDialogs['confirmMacroConflict']>(),
    pickMacroExportPath: vi.fn<MacroExchangeDialogs['pickMacroExportPath']>(),
  };
  const exchange = createMacroExchange({ store: lib.store, io: lib.io, dialogs, logger });
  const file = (name: string, content: Buffer | string) => {
    const path = join(lib.root, name);
    writeFileSync(path, content);
    return path;
  };
  const importPaths = async (...paths: string[]) => {
    dialogs.pickMacroImportPaths.mockResolvedValueOnce(paths);
    const result = await exchange.importFiles();
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const names = async () => {
    const list = await lib.store.list();
    return list.ok ? list.value.macros.map((m) => m.name).sort() : [];
  };
  return { ...lib, dialogs, exchange, file, importPaths, names };
}

describe('Makroimport', () => {
  it('übernimmt gute Dateien und nennt die übrigen mit Grund', async () => {
    const t = setup();
    const m = macro();
    const extra = JSON.parse(bytesOf(macro({ name: 'Neuer' })).toString()) as object;
    const result = await t.importPaths(
      t.file('a.json', bytesOf(m)),
      t.file('b.json', '{'),
      t.file('c.json', JSON.stringify({ ...extra, extra: true })),
      join(t.root, 'fehlt.json'),
      t.root,
    );
    expect(result.importedIds).toHaveLength(2);
    expect(result.strippedFields).toBe(true);
    expect(result.skipped).toEqual([
      { fileName: 'b.json', reason: 'macroInvalid' },
      { fileName: 'fehlt.json', reason: 'macroFileUnreadable' },
      { fileName: expect.any(String) as string, reason: 'macroFileLink' },
    ]);
    expect(t.dialogs.confirmMacroConflict).not.toHaveBeenCalled();
  });

  it('fragt je gleicher ID: ersetzen, als Kopie, überspringen', async () => {
    const t = setup();
    const m = macro({ name: 'Alt' });
    await t.store.save(m);
    const next = t.file('neu.json', bytesOf({ ...m, name: 'Neu' }));

    t.dialogs.confirmMacroConflict.mockResolvedValueOnce({ choice: 'skip', applyToAll: false });
    expect((await t.importPaths(next)).skipped).toEqual([
      { fileName: 'neu.json', reason: 'macroSkipped' },
    ]);
    expect(await t.names()).toEqual(['Alt']);
    expect(t.dialogs.confirmMacroConflict).toHaveBeenLastCalledWith({
      name: 'Neu',
      existingName: 'Alt',
      fileName: 'neu.json',
      offerAll: false,
    });

    t.dialogs.confirmMacroConflict.mockResolvedValueOnce({ choice: 'copy', applyToAll: false });
    const copied = await t.importPaths(next);
    expect(copied.importedIds[0]).not.toBe(m.id);
    expect(await t.names()).toEqual(['Alt', 'Neu']);

    t.dialogs.confirmMacroConflict.mockResolvedValueOnce({ choice: 'replace', applyToAll: false });
    expect((await t.importPaths(next)).importedIds).toEqual([m.id]);
    expect(await t.names()).toEqual(['Neu', 'Neu']);
    // Die ersetzte Fassung liegt im Papierkorb; überspringen und kopieren legen nichts weg.
    expect(t.trashed).toEqual([join(t.dir, `${m.id}.ecadmacro.json.old`)]);
  });

  it('lässt die alte Fassung stehen, wenn der Papierkorb nicht geht', async () => {
    const t = setup();
    const m = macro({ name: 'Alt' });
    await t.store.save(m);
    const failing = createMacroExchange({
      store: createMacroStore({
        dir: t.dir,
        io: t.io,
        logger,
        trash: () => Promise.reject(new Error('no bin')),
      }),
      io: t.io,
      dialogs: t.dialogs,
      logger,
    });
    t.dialogs.pickMacroImportPaths.mockResolvedValueOnce([
      t.file('neu.json', bytesOf({ ...m, name: 'Neu' })),
    ]);
    t.dialogs.confirmMacroConflict.mockResolvedValueOnce({ choice: 'replace', applyToAll: false });
    const result = await failing.importFiles();
    expect(result.ok ? result.value.skipped : null).toEqual([
      { fileName: 'neu.json', reason: 'macroDelete' },
    ]);
    expect(await t.names()).toEqual(['Alt']);
  });

  it('„für alle“ fragt nur einmal, auch bei doppelter ID in einer Auswahl', async () => {
    const t = setup();
    const m = macro();
    const paths = ['1.json', '2.json', '3.json'].map((name) => t.file(name, bytesOf(m)));
    t.dialogs.confirmMacroConflict.mockResolvedValueOnce({ choice: 'skip', applyToAll: true });
    const result = await t.importPaths(...paths);
    expect(result.importedIds).toEqual([m.id]);
    expect(result.skipped).toHaveLength(2);
    expect(t.dialogs.confirmMacroConflict).toHaveBeenCalledTimes(1);
  });

  it('Abbruch im Dateidialog → CANCELLED', async () => {
    const t = setup();
    t.dialogs.pickMacroImportPaths.mockResolvedValueOnce(null);
    const result = await t.exchange.importFiles();
    expect(result.ok ? '' : result.error.code).toBe('CANCELLED');
  });
});

describe('Makroexport', () => {
  it('Export → Import → Export ist bytegleich', async () => {
    const t = setup();
    // Schlüssel absichtlich in anderer Reihenfolge und eingerückt wie von Hand geschrieben.
    const m = macro();
    const first = t.file(
      'quelle.json',
      JSON.stringify({ macro: m, formatVersion: 1, format: 'ecad-studio.macro' }),
    );
    await t.importPaths(first);
    const out1 = join(t.root, 'eins.ecadmacro.json');
    t.dialogs.pickMacroExportPath.mockResolvedValueOnce(out1);
    expect((await t.exchange.exportFile(m.id)).ok).toBe(true);
    expect(t.dialogs.pickMacroExportPath).toHaveBeenLastCalledWith(
      'Motorabgang Direktstart.ecadmacro.json',
    );

    await t.store.remove(m.id);
    await t.importPaths(out1);
    const out2 = join(t.root, 'zwei');
    t.dialogs.pickMacroExportPath.mockResolvedValueOnce(out2);
    expect((await t.exchange.exportFile(m.id)).ok).toBe(true);
    expect(readFileSync(`${out2}.ecadmacro.json`)).toEqual(readFileSync(out1));
    // Nichts geht verloren: exportiert ist die ganze Fixture (Version 1 gelesen, Version 2 geschrieben).
    expect(JSON.parse(readFileSync(out1, 'utf8'))).toEqual({
      format: 'ecad-studio.macro',
      formatVersion: 2,
      macro: m,
    });
  });

  it('Abbruch und unbekannte ID', async () => {
    const t = setup();
    const m = macro();
    const unknown = await t.exchange.exportFile(m.id);
    expect(unknown.ok ? '' : unknown.error.params?.['reason']).toBe('macroUnknown');
    await t.store.save(m);
    t.dialogs.pickMacroExportPath.mockResolvedValueOnce(null);
    const cancelled = await t.exchange.exportFile(m.id);
    expect(cancelled.ok ? '' : cancelled.error.code).toBe('CANCELLED');
  });

  it('schlägt als Dateinamen nie Pfadteile oder Gerätenamen vor', () => {
    expect(toMacroFileName('..\\..\\a/b:c')).toBe('_.._a_b_c');
    expect(toMacroFileName('con')).toBe('_con');
    expect(toMacroFileName(' .. ')).toBe('macro');
  });
});
