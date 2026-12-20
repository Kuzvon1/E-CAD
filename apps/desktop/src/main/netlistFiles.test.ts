import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger, NetlistFile } from '@ecad/core/contracts';
import { NetlistFormat } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { createNetlistFiles, toNetlistFileName } from './netlistFiles';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const goldenPath = join(
  import.meta.dirname,
  '../../../../packages/core/test/fixtures/circuits/motor-starter.netlist.json',
);

function setup(options: { path?: string | null; failWrite?: boolean } = {}) {
  const writes: { path: string; content: string }[] = [];
  const suggested: string[] = [];
  const files = createNetlistFiles({
    dialogs: {
      pickNetlistExportPath: (name) => {
        suggested.push(name);
        return Promise.resolve(options.path === undefined ? 'C:/out/anlage' : options.path);
      },
    },
    fs: {
      writeText: (path, content) => {
        if (options.failWrite === true) return Promise.reject(new Error('disk full'));
        writes.push({ path, content });
        return Promise.resolve();
      },
    },
    logger: silent,
  });
  return { files, writes, suggested };
}

describe('netlistFiles', () => {
  it('schreibt die kanonische Serialisierung (bytegleich zur Golden-Netzliste Motorstarter)', async () => {
    const golden = readFileSync(goldenPath, 'utf8');
    const file = JSON.parse(golden) as NetlistFile;
    // Reihenfolge der Schlüssel des Renderers spielt keine Rolle: Main serialisiert selbst.
    const shuffled = {
      unconnected: file.unconnected,
      nets: file.nets,
      formatVersion: file.formatVersion,
      format: file.format,
    } as NetlistFile;
    const { files, writes, suggested } = setup();
    const result = await files.exportFile({ file: shuffled, suggestedName: 'Motorstarter' });
    expect(result).toEqual({ ok: true, value: null });
    expect(suggested).toEqual(['Motorstarter.ecadnet.json']);
    expect(writes).toHaveLength(1);
    expect(writes[0]?.path).toBe('C:/out/anlage.ecadnet.json');
    expect(writes[0]?.content).toBe(golden);
  });

  it('behält eine vorhandene .json-Endung', async () => {
    const { files, writes } = setup({ path: 'C:/out/x.ecadnet.json' });
    const file = { format: NetlistFormat.id, formatVersion: 1, nets: [], unconnected: [] };
    await files.exportFile({ file, suggestedName: 'x' });
    expect(writes[0]?.path).toBe('C:/out/x.ecadnet.json');
  });

  it('Abbruch im Dialog, ungültige Netzliste und Schreibfehler', async () => {
    const file = { format: NetlistFormat.id, formatVersion: 1, nets: [], unconnected: [] };
    const cancelled = await setup({ path: null }).files.exportFile({ file, suggestedName: 'x' });
    expect(cancelled).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    const invalid = setup();
    const bad = await invalid.files.exportFile({
      file: { ...file, formatVersion: 99 },
      suggestedName: 'x',
    });
    expect(bad).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(invalid.suggested).toEqual([]);
    const failed = await setup({ failWrite: true }).files.exportFile({ file, suggestedName: 'x' });
    expect(failed).toMatchObject({
      ok: false,
      error: { code: 'SAVE_FAILED', params: { reason: 'netlistWrite' } },
    });
  });

  it('Dateiname: Endung angehängt, leerer Name ersetzt', () => {
    expect(toNetlistFileName('Anlage')).toBe('Anlage.ecadnet.json');
    expect(toNetlistFileName('  ')).toBe('netlist.ecadnet.json');
  });
});
