/**
 * Paketierung (ADR 0071). Aufruf über `pnpm dist` (scripts/dist.mjs); das Skript legt vorher `release/app` an, aus
 * dem das Archiv entsteht: nur `out/**` und eine kleine `package.json`, keine `node_modules`.
 */
import { readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const electronPackage = require.resolve('electron/package.json');

/** Feste Kennung des Installers. Ein Wechsel stellt alte und neue Fassung nebeneinander. */
export const NsisGuid = '81efb28d-e552-4090-a6be-bb42ade355fb';

export default {
  appId: 'ecadstudio.desktop',
  productName: 'ECAD Studio',
  copyright: 'ECAD Studio',
  // Electron aus dem Projekt, kein zweiter Download.
  electronDist: join(dirname(electronPackage), 'dist'),
  electronVersion: JSON.parse(readFileSync(electronPackage, 'utf8')).version,
  directories: { app: 'release/app', output: 'release', buildResources: 'build' },
  // Ohne den Ausschluss sammelt electron-builder die Abhängigkeiten des Projekts (samt Quelltext) ein.
  files: ['out/**', 'package.json', '!**/node_modules/**'],
  asar: true,
  npmRebuild: false,
  nodeGypRebuild: false,
  publish: null,
  electronFuses: {
    runAsNode: false,
    enableCookieEncryption: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    loadBrowserProcessSpecificV8Snapshot: false,
    grantFileProtocolExtraPrivileges: false,
  },
  // Electrons Vorgabeprogramm hat im Paket nichts zu suchen (gilt für Ordner und Installer).
  afterPack: ({ appOutDir }) => {
    rmSync(join(appOutDir, 'resources/default_app.asar'), { force: true });
  },
  fileAssociations: [
    { ext: 'ecad', name: 'ECADStudio.Project', description: 'ECAD Studio Projekt', role: 'Editor' },
  ],
  win: { target: [{ target: 'nsis', arch: ['x64'] }], icon: 'build/icon.ico' },
  nsis: {
    guid: NsisGuid,
    oneClick: true,
    perMachine: false,
    deleteAppDataOnUninstall: false,
    // Kein Aktualisierer (ADR 0079): keine Blockkarte und kein Hilfsprogramm, das Adminrechte anfordern kann.
    differentialPackage: false,
    packElevateHelper: false,
  },
  // Nur Konfiguration: hier weder gebaut noch geprüft (ADR 0071).
  linux: { target: ['AppImage'], icon: 'build/icon.png', category: 'Engineering' },
  mac: { target: ['dmg'], icon: 'build/icon.png', identity: null },
};
