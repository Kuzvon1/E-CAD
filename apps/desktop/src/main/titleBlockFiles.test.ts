import { ok } from '@ecad/core';
import { defaultTitleBlockTemplate } from '@ecad/core';
import {
  TitleBlockFormat,
  TitleBlockLimits,
  type Logger,
  type TitleBlockTemplateFile,
} from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { validateTitleBlockFile } from './ipc/validators';
import {
  createTitleBlockFiles,
  toTitleBlockFileName,
  type TitleBlockFileDialogs,
  type TitleBlockFileSystem,
} from './titleBlockFiles';

const warn = vi.fn();
const logger: Logger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn,
  error: vi.fn(),
  child: () => logger,
};

const validFile = (): TitleBlockTemplateFile => ({
  format: TitleBlockFormat.id,
  formatVersion: TitleBlockFormat.version,
  name: 'Meine Vorlage',
  definition: defaultTitleBlockTemplate.definition,
});

/** Vorlagen ohne Bilder. */
const images = {
  adopt: () => Promise.resolve(ok(null)),
  getImages: () => Promise.resolve(ok([])),
};

function setup(
  options: {
    text?: string;
    size?: number;
    readFails?: boolean;
    importPath?: string | null;
    exportPath?: string | null;
  } = {},
) {
  const written: { path: string; content: string }[] = [];
  const dialogs: TitleBlockFileDialogs = {
    pickTitleBlockImportPath: () =>
      Promise.resolve(
        options.importPath === undefined ? 'C:/x/vorlage.ecadframe.json' : options.importPath,
      ),
    pickTitleBlockExportPath: () =>
      Promise.resolve(options.exportPath === undefined ? 'C:/x/out' : options.exportPath),
  };
  const fs: TitleBlockFileSystem = {
    fileSize: () => {
      if (options.readFails === true) return Promise.reject(new Error('EACCES'));
      return Promise.resolve(options.size ?? (options.text ?? '').length);
    },
    readText: () => Promise.resolve(options.text ?? ''),
    writeText: (path, content) => {
      if (options.exportPath === 'C:/fail') return Promise.reject(new Error('ENOSPC'));
      written.push({ path, content });
      return Promise.resolve();
    },
  };
  return { files: createTitleBlockFiles({ dialogs, fs, images, logger }), written, dialogs };
}

const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'ok' : r.error?.code);

describe('Schriftfeld-Vorlage importieren', () => {
  it('liest eine gültige Datei', async () => {
    const t = setup({ text: JSON.stringify(validFile()) });
    const r = await t.files.importFile();
    expect(r.ok && r.value.name).toBe('Meine Vorlage');
  });

  it('Abbruch im Dialog ist CANCELLED', async () => {
    const r = await setup({ importPath: null }).files.importFile();
    expect(code(r)).toBe('CANCELLED');
  });

  it('ungültiges JSON, leere Datei, Array und Skalar sind INVALID_TEMPLATE_FILE', async () => {
    for (const text of ['', '{', 'nope', '[]', '42', 'null', '"x"']) {
      const r = await setup({ text }).files.importFile();
      expect(code(r), JSON.stringify(text)).toBe('INVALID_TEMPLATE_FILE');
    }
  });

  it('Datei über dem Größenlimit wird ohne Lesen abgelehnt', async () => {
    const text = JSON.stringify(validFile());
    const t = setup({ text, size: TitleBlockLimits.maxFileBytesWithImages + 1 });
    const readText = vi.fn();
    const r = await createTitleBlockFiles({
      dialogs: t.dialogs,
      images,
      fs: {
        fileSize: () => Promise.resolve(TitleBlockLimits.maxFileBytesWithImages + 1),
        readText,
        writeText: () => Promise.resolve(),
      },
      logger,
    }).importFile();
    expect(code(r)).toBe('INVALID_TEMPLATE_FILE');
    expect(readText).not.toHaveBeenCalled();
  });

  it('die größere Grenze gilt nur für Dateien mit Bildern (M15)', async () => {
    const text = JSON.stringify(validFile());
    const r = await setup({ text, size: TitleBlockLimits.maxFileBytes + 1 }).files.importFile();
    expect(code(r)).toBe('INVALID_TEMPLATE_FILE');
  });

  it('genau am Größenlimit wird noch gelesen', async () => {
    const text = JSON.stringify(validFile());
    const r = await setup({ text, size: TitleBlockLimits.maxFileBytes }).files.importFile();
    expect(code(r)).toBe('ok');
  });

  it('Lesefehler ergibt FILE_ACCESS_DENIED und eine Warnung im Log', async () => {
    const r = await setup({ readFails: true }).files.importFile();
    expect(code(r)).toBe('FILE_ACCESS_DENIED');
    expect(warn).toHaveBeenCalled();
  });

  it('unbekannte Felder werden beim Import entfernt und protokolliert (ADR 0023)', async () => {
    warn.mockClear();
    const base = validFile();
    const text = JSON.stringify({
      ...base,
      extra: true,
      definition: { ...base.definition, zukunft: { a: 1 } },
    });
    const r = await setup({ text }).files.importFile();
    expect(r.ok && r.value).toEqual(base);
    expect(warn).toHaveBeenCalledWith('title block import: unknown fields ignored', {
      fields: ['file.extra', 'file.definition.zukunft'],
    });
  });

  it('falsche Kennung, neuere Formatversion, fehlender Name und kaputte Definition werden abgelehnt', async () => {
    const base = validFile();
    const cases: Record<string, unknown> = {
      falschesFormat: { ...base, format: 'andere.app' },
      zuNeu: { ...base, formatVersion: TitleBlockFormat.fileVersion + 1 },
      versionNull: { ...base, formatVersion: 0 },
      versionKomma: { ...base, formatVersion: 1.5 },
      ohneName: { ...base, name: '' },
      zuLangerName: { ...base, name: 'x'.repeat(TitleBlockLimits.nameMaxLength + 1) },
      ohneDefinition: { format: base.format, formatVersion: 1, name: 'x' },
      definitionKaputt: { ...base, definition: { ...base.definition, titleBlock: 'x' } },
    };
    for (const [name, value] of Object.entries(cases)) {
      const r = await setup({ text: JSON.stringify(value) }).files.importFile();
      expect(code(r), name).toBe('INVALID_TEMPLATE_FILE');
    }
  });

  it('zu viele Felder oder Grafiken in der Definition werden abgelehnt', async () => {
    const base = validFile();
    const field = base.definition.titleBlock.fields[0];
    if (field === undefined) throw new Error('Standardvorlage ohne Felder');
    const tooManyFields = {
      ...base,
      definition: {
        ...base.definition,
        titleBlock: {
          ...base.definition.titleBlock,
          fields: Array.from({ length: TitleBlockLimits.maxFields + 1 }, () => field),
        },
      },
    };
    const r = await setup({ text: JSON.stringify(tooManyFields) }).files.importFile();
    expect(code(r)).toBe('INVALID_TEMPLATE_FILE');
  });

  it('Prototype-Pollution-Schlüssel im JSON verändern nichts und führen nicht zu Erfolg', async () => {
    const text = `{"__proto__":{"polluted":true},"format":"${TitleBlockFormat.id}","formatVersion":1,"name":"x"}`;
    const r = await setup({ text }).files.importFile();
    expect(code(r)).toBe('INVALID_TEMPLATE_FILE');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });
});

describe('Schriftfeld-Vorlage exportieren', () => {
  it('schreibt formatiertes JSON mit Endung .ecadframe.json und Zeilenumbruch am Ende', async () => {
    const t = setup({ exportPath: 'C:/x/out' });
    const r = await t.files.exportFile(validFile());
    expect(r.ok).toBe(true);
    expect(t.written[0]?.path).toBe('C:/x/out.ecadframe.json');
    expect(t.written[0]?.content.endsWith('}\n')).toBe(true);
    expect(JSON.parse(t.written[0]?.content ?? '')).toEqual(validFile());
  });

  it('behält eine vom Anwender gewählte .json-Endung', async () => {
    const t = setup({ exportPath: 'C:/x/mein.JSON' });
    await t.files.exportFile(validFile());
    expect(t.written[0]?.path).toBe('C:/x/mein.JSON');
  });

  it('Abbruch ist CANCELLED, Schreibfehler ist SAVE_FAILED', async () => {
    expect(code(await setup({ exportPath: null }).files.exportFile(validFile()))).toBe('CANCELLED');
    expect(code(await setup({ exportPath: 'C:/fail' }).files.exportFile(validFile()))).toBe(
      'SAVE_FAILED',
    );
  });

  it('Export und Import sind verlustfrei (Roundtrip)', async () => {
    const t = setup({ exportPath: 'C:/x/out' });
    await t.files.exportFile(validFile());
    const again = setup({ text: t.written[0]?.content ?? '' });
    const r = await again.files.importFile();
    expect(r.ok && r.value).toEqual(validFile());
  });
});

describe('toTitleBlockFileName', () => {
  it('ersetzt unzulässige Zeichen und fällt bei leerem Namen auf template zurück', () => {
    expect(toTitleBlockFileName('A/B:C?')).toBe('A_B_C_.ecadframe.json');
    expect(toTitleBlockFileName('Größe ä')).toBe('Größe ä.ecadframe.json');
    expect(toTitleBlockFileName('   ')).toBe('template.ecadframe.json');
    expect(toTitleBlockFileName('')).toBe('template.ecadframe.json');
  });
});

describe('validateTitleBlockFile', () => {
  it('akzeptiert die Standardvorlage und lehnt Nicht-Objekte ab', () => {
    expect(validateTitleBlockFile(validFile()).ok).toBe(true);
    for (const v of [null, undefined, 1, 'x', [], () => 1]) {
      expect(validateTitleBlockFile(v).ok).toBe(false);
    }
  });
});
