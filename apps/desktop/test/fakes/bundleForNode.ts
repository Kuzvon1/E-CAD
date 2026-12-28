/** Baut eine TypeScript-Datei zu einem Node-Modul, für Tests mit echtem Thread oder eigenem Prozess. */
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'vite';

export async function bundleForNode(source: URL, outDir: string, name: string): Promise<string> {
  await build({
    configFile: false,
    logLevel: 'error',
    ssr: { noExternal: true },
    build: {
      ssr: fileURLToPath(source),
      outDir,
      emptyOutDir: false,
      minify: false,
      rolldownOptions: { output: { entryFileNames: name, format: 'es' } },
    },
  });
  return join(outDir, name);
}
