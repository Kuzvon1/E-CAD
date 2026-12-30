import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';
import { thirdPartyLicenses } from './scripts/thirdParty';

/** Workspace-Pakete sind TypeScript-Quelltext und müssen ins Bundle (nicht extern). */
const workspacePackages = [
  '@ecad/core',
  '@ecad/db',
  '@ecad/io',
  '@ecad/render',
  '@ecad/reports',
  '@ecad/symbols',
];

/**
 * Nur im Dev-Server: lockert die CSP minimal (React-Refresh-Preamble ist ein Inline-Skript,
 * HMR nutzt einen WebSocket zum lokalen Vite-Server). Der Produktions-Build behält die strikte CSP
 * aus index.html (ADR 0004).
 */
function devContentSecurityPolicy(): Plugin {
  const devPolicy = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self' ws://localhost:* http://localhost:*",
    "object-src 'none'",
    "base-uri 'none'",
  ].join('; ');
  return {
    name: 'ecad-dev-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(
        /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")[^"]*(")/,
        `$1${devPolicy}$2`,
      );
    },
  };
}

/**
 * Legt Lizenz, NOTICE (AutomationML-Quellenangabe) und die OFL-Lizenz der gebündelten Schrift neben das
 * Renderer-Bundle (`out/renderer/licenses/`).
 */
function bundleLicenses(): Plugin {
  const files = {
    'NotoSans-OFL.txt': './src/renderer/assets/fonts/OFL.txt',
    'LICENSE.txt': '../../LICENSE',
    'NOTICE.txt': '../../NOTICE',
  };
  return {
    name: 'ecad-licenses',
    apply: 'build',
    generateBundle() {
      for (const [name, source] of Object.entries(files)) {
        this.emitFile({
          type: 'asset',
          fileName: `licenses/${name}`,
          source: readFileSync(new URL(source, import.meta.url)),
        });
      }
    },
  };
}

/**
 * Legt die gebündelte Schrift neben das Main-Bundle (`out/main/fonts/`): Der PDF-Export lädt sie in Main
 * selbst, nie vom Renderer (ADR 0033). Gilt für Build und Dev (Main wird auch in Dev gebaut).
 */
// Gleicher Pfad in src/main/reports/reportFiles.ts (`ReportFontRelativePath`).
const MainFontFileName = 'fonts/NotoSans-Regular.ttf';
function bundleFontForMain(): Plugin {
  const font = new URL('./src/renderer/assets/fonts/NotoSans-Regular.ttf', import.meta.url);
  const license = new URL('./src/renderer/assets/fonts/OFL.txt', import.meta.url);
  return {
    name: 'ecad-main-font',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: MainFontFileName, source: readFileSync(font) });
      this.emitFile({
        type: 'asset',
        fileName: 'fonts/NotoSans-OFL.txt',
        source: readFileSync(license),
      });
    },
  };
}

export default defineConfig({
  main: {
    plugins: [bundleFontForMain(), thirdPartyLicenses('main')],
    build: {
      // Das Paket hat keine `node_modules`: auch i18next kommt ins Bundle (ADR 0071).
      externalizeDeps: { exclude: [...workspacePackages, 'i18next'] },
    },
  },
  preload: {
    plugins: [thirdPartyLicenses('preload')],
    build: {
      // Sandbox-Preload kann keine Node-Module nachladen: alles ins Bundle, nur `electron` bleibt extern.
      externalizeDeps: false,
      rolldownOptions: {
        input: {
          index: 'src/preload/index.ts',
          // Eigener kleiner Preload der Plugin-Sandbox (ADR 0068).
          'plugin-sandbox': 'src/plugin-sandbox/preload.ts',
        },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    plugins: [
      react(),
      devContentSecurityPolicy(),
      bundleLicenses(),
      thirdPartyLicenses('renderer'),
    ],
    build: {
      // Zweite Seite: das Handbuchfenster (ADR 0080).
      // Benannt: das Skript der Hauptseite heißt weiter `index-…`.
      rolldownOptions: {
        input: { index: 'src/renderer/index.html', manual: 'src/renderer/manual.html' },
      },
    },
  },
});
