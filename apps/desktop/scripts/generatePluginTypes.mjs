/**
 * Erzeugt `ecad-plugin.d.ts` (Typdatei für Plugin-Autoren) aus dem Contract `pluginApi.ts` per `tsc`.
 * Aufruf: `node apps/desktop/scripts/generatePluginTypes.mjs`. Ein Test hält Datei und Contract gleich.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath, URL } from 'node:url';
import process from 'node:process';
import ts from 'typescript';

export const pluginTypesSource = new URL(
  '../../../packages/core/src/contracts/pluginApi.ts',
  import.meta.url,
);
export const pluginTypesTarget = new URL(
  '../src/main/plugins/ecad-plugin.d.ts.txt',
  import.meta.url,
);

export function generatePluginTypes() {
  const source = readFileSync(pluginTypesSource, 'utf8').replaceAll('\r\n', '\n');
  const { outputText } = ts.transpileDeclaration(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2023, newLine: ts.NewLineKind.LineFeed },
    fileName: 'pluginApi.ts',
  });
  const version = /PluginApiVersion = ["']([^"']+)["']/.exec(source)?.[1] ?? '';
  // Ohne `export`: Plugins sind klassische Skripte, alle Namen gelten global.
  // Die Konstanten des Contracts gibt es im Worker nicht: nur ihre Typen bleiben.
  const global = outputText
    .replace(/^export (?=declare|interface|type)/gm, '')
    .replace(/^declare const PluginApiVersion\b.*\n/m, '')
    .replace(
      /^declare const PluginErrorNames: readonly \[([^\]]*)\];\ntype PluginErrorName = .*$/m,
      (_match, names) => `type PluginErrorName = ${names.split(', ').join(' | ')};`,
    );
  return [
    `// ECAD Studio plugin API ${version}. Generated file, do not edit.`,
    '// Plugins are classic scripts: everything here is global, `ecad` included.',
    '',
    global.trimEnd(),
    'declare const ecad: EcadPluginApi;',
    '',
  ].join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  writeFileSync(fileURLToPath(pluginTypesTarget), generatePluginTypes(), 'utf8');
}
