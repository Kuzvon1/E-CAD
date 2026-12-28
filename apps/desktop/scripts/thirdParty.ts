/**
 * `THIRD-PARTY.txt` aus den Paketen, die wirklich in den Bundles stecken (ADR 0071). Ein Paket ohne Lizenztext
 * bricht den Bau ab. electron-vite baut Main, Preload und Renderer nacheinander im selben Prozess: Die ersten
 * beiden sammeln, das Renderer-Bundle schreibt die Datei.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

export type BundlePart = 'main' | 'preload' | 'renderer';

/** Paketordner zu einer Modul-ID oder `null` (eigener Quelltext, Workspace-Paket, virtuelles Modul). */
export function packageDirOf(moduleId: string): string | null {
  const path = moduleId.replace(/^\0+/, '').replace(/\?.*$/, '').replaceAll('\\', '/');
  const match = /^(.*\/node_modules\/(?:@[^/]+\/[^/]+|[^@./][^/]*))\//.exec(path);
  return match?.[1] ?? null;
}

/** Werkzeuge, deren Hilfscode als virtuelles Modul im Ergebnis landet. */
export function helperPackageOf(moduleId: string): 'vite' | 'rolldown' | null {
  if (/^\0?vite\//.test(moduleId)) return 'vite';
  return /^\0?rolldown\//.test(moduleId) ? 'rolldown' : null;
}

export interface LicensedPackage {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly text: string;
}

export function readLicensedPackage(dir: string): LicensedPackage {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    license?: string;
  };
  const names = readdirSync(dir).sort();
  const licenses = names.filter((name) => /^(licen[cs]e|copying)([.-].*)?$/i.test(name));
  if (licenses.length === 0) {
    throw new Error(`Paket ohne Lizenztext: ${manifest.name}@${manifest.version}`);
  }
  const text = [...licenses, ...names.filter((name) => /^notice([.-].*)?$/i.test(name))]
    .map((name) => readFileSync(join(dir, name), 'utf8').replaceAll('\r\n', '\n'))
    // Vite hängt die Lizenzen seiner eigenen Abhängigkeiten an; im Bundle steckt nur Vites eigener Code.
    .map((content) => content.split('\n# Licenses of bundled dependencies')[0] ?? content)
    .map((content) => content.trim())
    .join('\n\n');
  return {
    name: manifest.name,
    version: manifest.version,
    license: manifest.license ?? 'siehe Text',
    text,
  };
}

export function formatThirdParty(packages: readonly LicensedPackage[]): string {
  const sorted = [...packages].sort((a, b) =>
    a.name === b.name ? a.version.localeCompare(b.version) : a.name < b.name ? -1 : 1,
  );
  const rule = '-'.repeat(78);
  const blocks = sorted.map(
    (entry) =>
      `${rule}\n${entry.name} ${entry.version} (${entry.license})\n${rule}\n\n${entry.text}`,
  );
  return `ECAD Studio enthält die folgenden Bibliotheken.\n\n${blocks.join('\n\n')}\n`;
}

const dirs = new Set<string>();
const parts = new Set<BundlePart>();
const toolDirs = createRequire(import.meta.url);

export function thirdPartyLicenses(part: BundlePart): Plugin {
  return {
    name: 'ecad-third-party',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        for (const id of Object.keys(output.modules)) {
          const helper = helperPackageOf(id);
          const dir =
            helper === 'vite'
              ? dirname(toolDirs.resolve('vite/package.json'))
              : helper === 'rolldown'
                ? dirname(
                    createRequire(toolDirs.resolve('vite/package.json')).resolve(
                      'rolldown/package.json',
                    ),
                  )
                : packageDirOf(id);
          if (dir !== null && existsSync(join(dir, 'package.json'))) dirs.add(dir);
        }
      }
      parts.add(part);
      if (part !== 'renderer') return;
      if (!parts.has('main') || !parts.has('preload')) {
        this.error('THIRD-PARTY.txt: Main und Preload wurden nicht im selben Lauf gebaut');
      }
      const packages = new Map(
        [...dirs].map((dir) => {
          const entry = readLicensedPackage(dir);
          return [`${entry.name}@${entry.version}`, entry] as const;
        }),
      );
      this.emitFile({
        type: 'asset',
        fileName: 'licenses/THIRD-PARTY.txt',
        source: formatThirdParty([...packages.values()]),
      });
    },
  };
}
