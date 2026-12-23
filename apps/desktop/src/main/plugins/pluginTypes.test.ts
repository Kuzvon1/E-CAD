import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { PluginLimits, PluginSandboxChannel } from '@ecad/core/contracts';
// @ts-expect-error -- Generator ist ein reines Node-Skript ohne Typen
import { generatePluginTypes, pluginTypesTarget } from '../../../scripts/generatePluginTypes.mjs';

const read = (url: URL): string => readFileSync(url, 'utf8').replaceAll('\r\n', '\n');
const generate = generatePluginTypes as () => string;

/** Fehlermeldungen beim Übersetzen eines Plugins gegen die Typdatei. */
function check(source: string): string[] {
  const types = fileURLToPath(pluginTypesTarget as URL);
  const files = new Map([
    ['/ecad-plugin.d.ts', readFileSync(types, 'utf8')],
    ['/main.ts', source],
  ]);
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2023,
    lib: ['lib.es2023.d.ts'],
    types: [],
  };
  const host = ts.createCompilerHost(options);
  const base = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version) => {
    const text = files.get(name);
    return text === undefined
      ? base(name, version)
      : ts.createSourceFile(name, text, version, true);
  };
  const program = ts.createProgram([...files.keys()], options, host);
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '));
}

describe('ecad-plugin.d.ts', () => {
  it('entspricht dem Contract (sonst: node apps/desktop/scripts/generatePluginTypes.mjs)', () => {
    expect(read(pluginTypesTarget as URL)).toBe(generate());
  });

  it('übersetzt ein Plugin und lehnt unbekannte Aufrufe ab', () => {
    const plugin = `ecad.commands.register('go', async () => {
      const devices = await ecad.document.query('device', { limit: 10 });
      await ecad.document.edit('x', [{ type: 'updateDevice', id: devices.records[0]!.id }]);
    });`;
    expect(check(plugin)).toEqual([]);
    expect(check('ecad.project.save();')).toHaveLength(1);
  });

  it('Sandbox-Preload nutzt Kanal und Grenze aus dem Contract', () => {
    const preload = read(new URL('../../plugin-sandbox/preload.ts', import.meta.url));
    expect(preload).toContain(`'${PluginSandboxChannel}'`);
    expect(PluginLimits.maxMessageBytes).toBe(4_194_304);
  });
});
