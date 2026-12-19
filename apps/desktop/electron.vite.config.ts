import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

/** Workspace-Pakete sind TypeScript-Quelltext und müssen ins Bundle (nicht extern). */
const workspacePackages = ['@ecad/core', '@ecad/db'];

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

/** Legt die OFL-Lizenz der gebündelten Schrift neben das Renderer-Bundle (Lizenzpflicht, M4). */
function bundleFontLicense(): Plugin {
  const source = new URL('./src/renderer/assets/fonts/OFL.txt', import.meta.url);
  return {
    name: 'ecad-font-license',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'licenses/NotoSans-OFL.txt',
        source: readFileSync(source),
      });
    },
  };
}

export default defineConfig({
  main: {
    build: {
      externalizeDeps: { exclude: workspacePackages },
    },
  },
  preload: {
    build: {
      // Sandbox-Preload kann keine Node-Module nachladen: alles ins Bundle, nur `electron` bleibt extern.
      externalizeDeps: false,
      rolldownOptions: {
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    plugins: [react(), devContentSecurityPolicy(), bundleFontLicense()],
  },
});
