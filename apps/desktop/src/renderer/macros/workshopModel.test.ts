import {
  openMacroWorkshop,
  closeMacroWorkshop,
  createDocumentState,
  deleteObjects,
} from '@ecad/core';
import { createDocumentEditor, validateMacroFile } from '@ecad/core';
import { MacroDraftIntervalMs, type Macro } from '@ecad/core/contracts';
import { createSequentialIdGenerator } from '@ecad/core/test-support';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '../../../../../packages/core/test/fixtures/m11/macros/motorabgang.ecadmacro.json';
import {
  asNewMacro,
  createDraftWriter,
  macroChecksum,
  placeholderChanges,
  sameMacro,
  storedMacro,
} from './workshopModel';

function motorFeeder(): Macro {
  const checked = validateMacroFile(fixture, { unknownFields: 'reject' });
  if (!checked.ok) throw new Error('fixture');
  return checked.value.file.macro;
}

describe('Vergleich mit der gespeicherten Datei', () => {
  const macro = motorFeeder();

  it('hängt nicht an der Reihenfolge der Felder', () => {
    const reordered = Object.fromEntries(Object.entries(macro).reverse()) as unknown as Macro;
    expect(sameMacro(macro, reordered)).toBe(true);
    expect(macroChecksum(reordered)).toBe(macroChecksum(macro));
    expect(macroChecksum({ ...macro, name: 'x' })).not.toBe(macroChecksum(macro));
  });

  it('unterscheidet gelöscht von unlesbar', async () => {
    const failing = (reason: string) => ({
      getMacro: () =>
        Promise.resolve({
          ok: false as const,
          error: { code: 'VALIDATION_FAILED' as const, messageKey: '', params: { reason } },
        }),
    });
    expect(await storedMacro(failing('macroUnknown'), macro.id)).toEqual({
      ok: true,
      value: { checksum: '', missing: true },
    });
    expect((await storedMacro(failing('macroInvalid'), macro.id)).ok).toBe(false);
  });

  it('benennt „als neu speichern“ unterscheidbar und in der erlaubten Länge', () => {
    const copy = asNewMacro({ ...macro, name: 'a'.repeat(100) }, 'neu', 'id-2');
    expect(copy.id).toBe('id-2');
    expect(copy.name).toHaveLength(100);
    expect(copy.name.endsWith(' (neu)')).toBe(true);
  });

  it('nennt entfallene Zuordnungen nach dem Löschen in der Werkstatt', () => {
    const opened = openMacroWorkshop(macro);
    if (!opened.ok) throw new Error('open');
    const loaded = createDocumentState(opened.value.snapshot);
    if (!loaded.ok) throw new Error('state');
    const editor = createDocumentEditor(loaded.value, {
      generateId: createSequentialIdGenerator('ws'),
    });
    const bound = macro.placeholders
      .flatMap((p) => p.bindings)
      .flatMap((b) => (b.field === 'wire.crossSection' ? [b.objectId] : []));
    expect(bound.length).toBeGreaterThan(0);
    expect(editor.execute(deleteObjects(bound)).ok).toBe(true);
    const closed = closeMacroWorkshop(opened.value, editor.getState());
    if (!closed.ok) throw new Error(JSON.stringify(closed.error));
    const label = macro.placeholders.find((p) =>
      p.bindings.some((b) => b.field === 'wire.crossSection'),
    )?.label;
    expect(placeholderChanges(macro, closed.value.macro).removed).toContainEqual({
      label,
      count: bound.length,
    });
    expect(placeholderChanges(macro, macro)).toEqual({ removed: [], followed: [] });
  });
});

describe('Zwischenstand', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('schreibt fortlaufende Änderungen spätestens nach 2 s', async () => {
    vi.useFakeTimers();
    const times: number[] = [];
    const writer = createDraftWriter();
    const write = (): Promise<void> => {
      times.push(Date.now());
      return Promise.resolve();
    };
    const start = Date.now();
    // Alle 100 ms eine Änderung, 6 s lang: kein Aufschieben.
    for (let i = 0; i < 60; i += 1) {
      writer.changed(write);
      await vi.advanceTimersByTimeAsync(100);
    }
    await vi.advanceTimersByTimeAsync(MacroDraftIntervalMs);
    const gaps = times.map((at, i) => at - (times[i - 1] ?? start));
    expect(times.length).toBeGreaterThanOrEqual(4);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(MacroDraftIntervalMs);
  });

  it('schreibt nach dem Anhalten nichts mehr und lässt sich sofort leeren', async () => {
    vi.useFakeTimers();
    const write = vi.fn(() => Promise.resolve());
    const writer = createDraftWriter();
    writer.changed(write);
    await writer.flush();
    expect(write).toHaveBeenCalledTimes(1);
    writer.changed(write);
    await writer.stop();
    writer.changed(write);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(write).toHaveBeenCalledTimes(1);
  });
});
