import type { Language } from '@ecad/core/contracts';
import { SupportedLanguages } from '@ecad/core/contracts';
import type { Menu as ElectronMenu, MenuItemConstructorOptions } from 'electron';

export interface MenuActions {
  newProject(): void;
  open(): void;
  save(): void;
  saveAs(): void;
  closeProject(): void;
  quit(): void;
  setLanguage(language: Language): void;
}

export interface MenuInput {
  readonly t: (key: string) => string;
  readonly language: Language;
  readonly hasProject: boolean;
  readonly actions: MenuActions;
  readonly isDev: boolean;
  readonly platform?: NodeJS.Platform;
}

/** Baut die Menüvorlage (rein, ohne Electron-Laufzeit). Menü-IDs werden von E2E-Tests genutzt. */
export function buildMenuTemplate(input: MenuInput): MenuItemConstructorOptions[] {
  const { t, actions } = input;
  const platform = input.platform ?? process.platform;
  const file: MenuItemConstructorOptions = {
    id: 'file',
    label: t('menu.file.label'),
    submenu: [
      {
        id: 'file.new',
        label: t('menu.file.new'),
        accelerator: 'CmdOrCtrl+N',
        click: () => {
          actions.newProject();
        },
      },
      {
        id: 'file.open',
        label: t('menu.file.open'),
        accelerator: 'CmdOrCtrl+O',
        click: () => {
          actions.open();
        },
      },
      { type: 'separator' },
      {
        id: 'file.save',
        label: t('menu.file.save'),
        accelerator: 'CmdOrCtrl+S',
        enabled: input.hasProject,
        click: () => {
          actions.save();
        },
      },
      {
        id: 'file.saveAs',
        label: t('menu.file.saveAs'),
        accelerator: 'CmdOrCtrl+Shift+S',
        enabled: input.hasProject,
        click: () => {
          actions.saveAs();
        },
      },
      {
        id: 'file.close',
        label: t('menu.file.close'),
        accelerator: 'CmdOrCtrl+W',
        enabled: input.hasProject,
        click: () => {
          actions.closeProject();
        },
      },
      { type: 'separator' },
      {
        id: 'file.quit',
        label: t('menu.file.quit'),
        ...(platform === 'win32' ? {} : { accelerator: 'CmdOrCtrl+Q' }),
        click: () => {
          actions.quit();
        },
      },
    ],
  };
  const languageItems: MenuItemConstructorOptions[] = SupportedLanguages.map((language) => ({
    id: `view.language.${language}`,
    label: t(`menu.language.${language}`),
    type: 'radio',
    checked: input.language === language,
    click: () => {
      actions.setLanguage(language);
    },
  }));
  const viewSubmenu: MenuItemConstructorOptions[] = [
    { id: 'view.language', label: t('menu.view.language'), submenu: languageItems },
  ];
  if (input.isDev) {
    viewSubmenu.push(
      { type: 'separator' },
      { id: 'view.devtools', label: t('menu.view.toggleDevTools'), role: 'toggleDevTools' },
    );
  }
  return [file, { id: 'view', label: t('menu.view.label'), submenu: viewSubmenu }];
}

export function applyMenu(menuApi: typeof ElectronMenu, input: MenuInput): void {
  menuApi.setApplicationMenu(menuApi.buildFromTemplate(buildMenuTemplate(input)));
}
