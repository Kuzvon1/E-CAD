/* eslint-disable @typescript-eslint/unbound-method -- vi.fn()-Mocks */
import { SupportedLanguages } from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createMainI18n } from './i18n/mainI18n';
import { buildMenuTemplate, type MenuActions } from './menu';

function actions(): MenuActions {
  return {
    newProject: vi.fn(),
    open: vi.fn(),
    save: vi.fn(),
    saveAs: vi.fn(),
    closeProject: vi.fn(),
    quit: vi.fn(),
    setLanguage: vi.fn(),
  };
}

function find(
  items: unknown[],
  id: string,
):
  | {
      id?: string;
      accelerator?: string;
      enabled?: boolean;
      click?: () => void;
      checked?: boolean;
      submenu?: unknown[];
    }
  | undefined {
  for (const item of items as { id?: string; submenu?: unknown[] }[]) {
    if (item.id === id) return item;
    const hit = item.submenu && find(item.submenu, id);
    if (hit) return hit;
  }
  return undefined;
}

describe('buildMenuTemplate', () => {
  it('deutsches Dateimenü mit Tastenkürzeln', () => {
    const i18n = createMainI18n('de');
    const tpl = buildMenuTemplate({
      t: i18n.t,
      language: 'de',
      hasProject: true,
      actions: actions(),
      isDev: false,
      platform: 'win32',
    });
    expect(find(tpl, 'file')).toMatchObject({ label: 'Datei' });
    expect(find(tpl, 'file.new')).toMatchObject({ label: 'Neu', accelerator: 'CmdOrCtrl+N' });
    expect(find(tpl, 'file.open')).toMatchObject({ label: 'Öffnen …', accelerator: 'CmdOrCtrl+O' });
    expect(find(tpl, 'file.save')).toMatchObject({
      label: 'Speichern',
      accelerator: 'CmdOrCtrl+S',
      enabled: true,
    });
    expect(find(tpl, 'file.saveAs')).toMatchObject({ accelerator: 'CmdOrCtrl+Shift+S' });
    expect(find(tpl, 'file.quit')).toMatchObject({ label: 'Beenden' });
  });

  it('Speichern/Schließen sind ohne Projekt deaktiviert', () => {
    const i18n = createMainI18n('de');
    const tpl = buildMenuTemplate({
      t: i18n.t,
      language: 'de',
      hasProject: false,
      actions: actions(),
      isDev: false,
    });
    for (const id of ['file.save', 'file.saveAs', 'file.close'])
      expect(find(tpl, id)?.enabled).toBe(false);
    expect(find(tpl, 'file.new')?.enabled).toBeUndefined();
  });

  it('Aktionen werden ausgelöst; Sprachauswahl markiert die aktive Sprache', () => {
    const a = actions();
    const i18n = createMainI18n('en');
    const tpl = buildMenuTemplate({
      t: i18n.t,
      language: 'en',
      hasProject: true,
      actions: a,
      isDev: false,
    });
    find(tpl, 'file.new')?.click?.();
    find(tpl, 'view.language.de')?.click?.();
    expect(a.newProject).toHaveBeenCalled();
    expect(a.setLanguage).toHaveBeenCalledWith('de');
    expect(find(tpl, 'view.language.en')?.checked).toBe(true);
    expect(find(tpl, 'view.language.de')?.checked).toBe(false);
    for (const l of SupportedLanguages) expect(find(tpl, `view.language.${l}`)).toBeDefined();
  });

  it('Entwicklerwerkzeuge nur im Dev-Modus', () => {
    const i18n = createMainI18n('de');
    const base = { t: i18n.t, language: 'de' as const, hasProject: false, actions: actions() };
    expect(find(buildMenuTemplate({ ...base, isDev: false }), 'view.devtools')).toBeUndefined();
    expect(find(buildMenuTemplate({ ...base, isDev: true }), 'view.devtools')).toBeDefined();
  });
});
