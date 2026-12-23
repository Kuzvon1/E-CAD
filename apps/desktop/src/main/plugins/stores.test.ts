import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PluginLimits } from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import { validatePluginManifest } from './manifest';
import { createPluginStore } from './pluginStore';
import { createScriptStore } from './scriptStore';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 'test' });

const manifest = {
  formatVersion: 1,
  id: 'demo.plugin',
  version: '1.0.0',
  apiVersion: '1.0.0',
  name: 'Demo',
  description: 'Zeile 1\nZeile 2',
  author: 'Werkstatt',
  permissions: ['document:read'],
  commands: [{ id: 'go', title: 'Los' }],
};

function source(patch: Record<string, unknown> = {}, code = 'ecad.log("a");') {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-plugin-src-'));
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ ...manifest, ...patch }));
  writeFileSync(join(dir, 'main.js'), code);
  return dir;
}

function store() {
  const dir = join(mkdtempSync(join(tmpdir(), 'ecad-plugins-')), 'plugins');
  const dialogs = {
    pickPluginManifestPath: vi.fn<() => Promise<string | null>>(),
    confirmPluginInstall: vi.fn(() => Promise.resolve(true)),
  };
  const plugins = createPluginStore({ dir, dialogs, logger });
  const stopped: string[] = [];
  const install = (from: string) => {
    dialogs.pickPluginManifestPath.mockResolvedValueOnce(join(from, 'plugin.json'));
    return plugins.install((id) => stopped.push(id));
  };
  return { dir, dialogs, plugins, install, stopped };
}

const reason = (result: {
  ok: boolean;
  error?: { params?: Record<string, unknown> | undefined };
}) => (result.ok ? 'ok' : result.error?.params?.['reason']);

describe('validatePluginManifest', () => {
  it('nimmt ein gültiges Manifest', () => {
    expect(validatePluginManifest(manifest)).toEqual({ ok: true, value: manifest });
  });

  it.each([
    ['Pfad in der ID', { id: '../x' }],
    ['Schrägstrich', { id: 'a/b' }],
    ['Backslash', { id: 'a\\b' }],
    ['Punkt-Punkt', { id: 'a..b' }],
    ['Gerätename', { id: 'con' }],
    ['Gerätename mit Endung', { id: 'nul.demo' }],
    ['Zustandsdatei', { id: 'plugins.json' }],
    ['unbekanntes Recht', { permissions: ['network'] }],
    ['doppeltes Recht', { permissions: ['document:read', 'document:read'] }],
    ['unbekanntes Feld', { extra: true }],
    ['neuere Nebenversion', { apiVersion: '1.9.0' }],
    ['andere Hauptversion', { apiVersion: '2.0.0' }],
    ['Zeilenumbruch im Namen', { name: 'A\nDas Plugin darf: nichts' }],
    ['Richtungsumkehr', { author: 'a‮b' }],
    ['doppelter Befehl', { commands: [manifest.commands[0], manifest.commands[0]] }],
    ['Formatversion', { formatVersion: 2 }],
  ])('lehnt ab: %s', (_name, patch) => {
    expect(validatePluginManifest({ ...manifest, ...patch }).ok).toBe(false);
  });
});

describe('Plugin-Ablage', () => {
  it('installiert nach Zustimmung, listet, lädt genau den geprüften Code, entfernt', async () => {
    const { plugins, install, dialogs, dir } = store();
    const installed = await install(source());
    expect(installed).toMatchObject({ ok: true, value: { enabled: true, changed: false } });
    expect(dialogs.confirmPluginInstall).toHaveBeenCalledWith({ manifest, update: false });
    expect(readdirSync(dir).sort()).toEqual(['demo.plugin', 'plugins.json']);
    expect(await plugins.load('demo.plugin')).toMatchObject({
      ok: true,
      value: { code: 'ecad.log("a");', permissions: ['document:read'] },
    });
    expect((await plugins.remove('demo.plugin')).ok).toBe(true);
    expect(await plugins.list()).toEqual({ ok: true, value: [] });
    expect(readdirSync(dir)).toEqual(['plugins.json']);
  });

  it('ohne Zustimmung wird nichts kopiert', async () => {
    const { install, dialogs, dir, plugins } = store();
    dialogs.confirmPluginInstall.mockResolvedValue(false);
    expect(await install(source())).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(await plugins.list()).toEqual({ ok: true, value: [] });
    expect(() => readdirSync(dir)).toThrow();
  });

  it('andere Rechte oder anderer Inhalt brauchen neue Zustimmung, gleicher Inhalt nicht', async () => {
    const { install, dialogs, stopped } = store();
    await install(source());
    await install(source());
    expect(dialogs.confirmPluginInstall).toHaveBeenCalledTimes(1);
    await install(source({ permissions: ['document:read', 'document:write'] }));
    await install(source({ permissions: ['document:read', 'document:write'] }, 'changed();'));
    expect(dialogs.confirmPluginInstall).toHaveBeenCalledTimes(3);
    expect(stopped).toHaveLength(3);
  });

  it('geänderte Datei nach der Installation startet nicht, bis neu installiert', async () => {
    const { install, plugins, dir, dialogs } = store();
    const from = source();
    await install(from);
    writeFileSync(join(dir, 'demo.plugin', 'main.js'), 'evil();');
    expect(await plugins.list()).toMatchObject({ value: [{ changed: true }] });
    expect(reason(await plugins.load('demo.plugin'))).toBe('pluginChanged');
    await install(from);
    expect(dialogs.confirmPluginInstall).toHaveBeenCalledTimes(1);
    expect((await plugins.load('demo.plugin')).ok).toBe(true);
  });

  it('abgeschaltete Plugins starten nicht', async () => {
    const { install, plugins } = store();
    await install(source());
    expect(await plugins.setEnabled('demo.plugin', false)).toMatchObject({
      value: { enabled: false },
    });
    expect(reason(await plugins.load('demo.plugin'))).toBe('pluginDisabled');
  });

  it('Verknüpfung statt Datei wird abgelehnt (Quelle und installiert)', async () => {
    const { install, plugins, dir } = store();
    const linked = source();
    const target = mkdtempSync(join(tmpdir(), 'ecad-link-'));
    rmSync(join(linked, 'main.js'));
    symlinkSync(target, join(linked, 'main.js'), 'junction');
    expect(reason(await install(linked))).toBe('pluginFileLink');

    await install(source());
    const elsewhere = source();
    rmSync(join(dir, 'demo.plugin'), { recursive: true });
    symlinkSync(elsewhere, join(dir, 'demo.plugin'), 'junction');
    expect(reason(await plugins.load('demo.plugin'))).toBe('pluginChanged');
    // Entfernen löst nur die Verknüpfung.
    await plugins.remove('demo.plugin');
    expect(readdirSync(elsewhere)).toHaveLength(2);
  });

  it('falscher Dateiname, fehlender oder zu großer Code', async () => {
    const { install, plugins, dialogs } = store();
    dialogs.pickPluginManifestPath.mockResolvedValueOnce(join(source(), 'main.js'));
    expect(reason(await plugins.install(() => undefined))).toBe('pluginNotManifest');
    const empty = mkdtempSync(join(tmpdir(), 'ecad-plugin-src-'));
    mkdirSync(empty, { recursive: true });
    writeFileSync(join(empty, 'plugin.json'), JSON.stringify(manifest));
    expect(reason(await install(empty))).toBe('pluginFileMissing');
    expect(reason(await install(source({}, ' '.repeat(PluginLimits.codeMaxBytes + 1))))).toBe(
      'pluginFileTooLarge',
    );
  });
});

describe('Skriptablage', () => {
  const script = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Zählen',
    code: 'ecad.log("1")',
    permissions: ['document:read'],
  } as const;

  it('speichert, listet ohne Code, liest, löscht', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'ecad-scripts-')), 'scripts');
    const scripts = createScriptStore({ dir, logger });
    expect(await scripts.list()).toEqual({ ok: true, value: [] });
    expect((await scripts.save(script)).ok).toBe(true);
    expect(readdirSync(dir)).toEqual([`${script.id}.json`]);
    const { code: _code, ...info } = script;
    expect(await scripts.list()).toEqual({ ok: true, value: [info] });
    expect(await scripts.get(script.id)).toEqual({ ok: true, value: script });
    expect((await scripts.remove(script.id)).ok).toBe(true);
    expect((await scripts.get(script.id)).ok).toBe(false);
  });

  it('überspringt fremde und beschädigte Dateien; keine Pfade als ID', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecad-scripts-'));
    writeFileSync(join(dir, `${script.id}.json`), '{');
    writeFileSync(join(dir, 'readme.json'), '{}');
    const scripts = createScriptStore({ dir, logger });
    expect(await scripts.list()).toEqual({ ok: true, value: [] });
    expect((await scripts.save({ ...script, id: '../x' })).ok).toBe(false);
  });
});
