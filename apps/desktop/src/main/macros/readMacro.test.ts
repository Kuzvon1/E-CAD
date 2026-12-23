import { MacroLimits } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { bytesOf, macro } from '../../../test/macroFixtures';
import { createIoTaskHandler } from '../worker/tasks';
import { readMacro } from './readMacro';
import { validateMacroStub } from './validateMacroStub';

const read = (bytes: Uint8Array, unknownFields: 'reject' | 'strip' = 'reject') =>
  readMacro({ bytes, unknownFields }, validateMacroStub);
const reason = (bytes: Uint8Array | string) => {
  const result = read(typeof bytes === 'string' ? Buffer.from(bytes) : bytes);
  return result.ok ? 'ok' : result.error.params?.['reason'];
};
const file = (m: unknown, extra: object = {}) =>
  JSON.stringify({ format: 'ecad-studio.macro', formatVersion: 1, macro: m, ...extra });

describe('readMacro', () => {
  it('liest eine gültige Datei, auch mit BOM', () => {
    const m = macro();
    const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytesOf(m)]);
    for (const bytes of [bytesOf(m), withBom]) {
      expect(read(bytes)).toEqual({ ok: true, value: { macro: m, strippedFields: [] } });
    }
  });

  it('weist zu große, kaputte und fremde Dateien ab', () => {
    expect(reason(Buffer.alloc(MacroLimits.fileMaxBytes + 1, 0x20))).toBe('macroTooLarge');
    expect(reason('{"format":')).toBe('macroInvalid');
    expect(reason(Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x7d]))).toBe('macroInvalid');
    expect(reason('{"format":"x"}')).toBe('macroInvalid');
    expect(reason('null')).toBe('macroInvalid');
    expect(
      reason(JSON.stringify({ format: 'ecad-studio.macro', formatVersion: 2, macro: {} })),
    ).toBe('macroTooNew');
  });

  it('begrenzt die Verschachtelung vor dem Parsen', () => {
    const deep = `${'['.repeat(200_000)}${']'.repeat(200_000)}`;
    expect(reason(deep)).toBe('macroInvalid');
    // Klammern in Zeichenketten zählen nicht.
    expect(reason(bytesOf(macro({ description: '['.repeat(500) })))).toBe('ok');
  });

  it('lehnt __proto__ an jeder Stelle ab', () => {
    const json = file(macro()).replace('"anchor":{', '"anchor":{"__proto__":{"polluted":1},');
    expect(json).toContain('__proto__');
    expect(reason(json)).toBe('macroInvalid');
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it('nimmt als ID nur eine UUID (sie wird zum Dateinamen)', () => {
    for (const id of ['../x', 'a/b', 'C:\\x', 'ABCDEF00-0000-0000-0000-000000000000', '']) {
      expect(reason(file({ ...macro(), id }))).toBe('macroInvalid');
    }
  });

  it('unbekannte Felder: reject lehnt ab, strip entfernt und meldet', () => {
    const bytes = Buffer.from(file({ ...macro(), extra: 1 }, { more: 2 }));
    expect(read(bytes).ok).toBe(false);
    const stripped = read(bytes, 'strip');
    expect(stripped.ok && stripped.value.strippedFields).toEqual(['more', 'macro.extra']);
    expect(stripped.ok && 'extra' in stripped.value.macro).toBe(false);
  });

  it('läuft als Worker-Aufgabe, die Prüfung ist ersetzbar', () => {
    const handle = createIoTaskHandler({
      validateMacro: () => {
        throw new Error('boom');
      },
    });
    const result = handle({
      id: 1,
      task: 'readMacro',
      input: { bytes: bytesOf(macro()), unknownFields: 'reject' },
    });
    expect(result.ok ? '' : result.error.code).toBe('INTERNAL');
  });
});
