import type { EditorMenuCommand, EditorMenuState, Language } from '@ecad/core/contracts';
import { SupportedLanguages } from '@ecad/core/contracts';
import type { Menu as ElectronMenu, MenuItemConstructorOptions } from 'electron';

export interface MenuActions {
  newProject(): void;
  newFromTemplate(): void;
  open(): void;
  save(): void;
  saveAs(): void;
  closeProject(): void;
  quit(): void;
  setLanguage(language: Language): void;
  /** Bearbeiten-/Ansicht-Befehle, die der Renderer ausführt (Undo lebt dort, ADR 0013). */
  editorCommand(command: EditorMenuCommand): void;
}

export interface MenuInput {
  readonly t: (key: string, params?: Readonly<Record<string, string | number | boolean>>) => string;
  readonly language: Language;
  readonly hasProject: boolean;
  /** Zustand aus `editor:menu-state`; `null` solange der Renderer nichts gemeldet hat. */
  readonly editorState?: EditorMenuState | null;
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
      {
        id: 'file.newFromTemplate',
        label: t('menu.file.newFromTemplate'),
        click: () => {
          actions.newFromTemplate();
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
        id: 'file.projectProperties',
        label: t('menu.file.projectProperties'),
        enabled: input.hasProject,
        click: () => {
          actions.editorCommand('projectProperties');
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
  const state = input.editorState ?? null;
  const active = input.hasProject;
  const command = (id: EditorMenuCommand) => () => {
    actions.editorCommand(id);
  };
  const stepLabel = (base: string, labelKey: string | null): string =>
    labelKey === null ? t(base) : t(`${base}With`, { label: t(labelKey) });
  const edit: MenuItemConstructorOptions = {
    id: 'edit',
    label: t('menu.edit.label'),
    submenu: [
      {
        id: 'edit.undo',
        label: stepLabel('menu.edit.undo', state?.undoLabelKey ?? null),
        accelerator: 'CmdOrCtrl+Z',
        enabled: active && state?.canUndo === true,
        click: command('undo'),
      },
      {
        id: 'edit.redo',
        label: stepLabel('menu.edit.redo', state?.redoLabelKey ?? null),
        accelerator: 'CmdOrCtrl+Y',
        enabled: active && state?.canRedo === true,
        click: command('redo'),
      },
      {
        id: 'edit.redoAlt',
        label: t('menu.edit.redo'),
        accelerator: 'CmdOrCtrl+Shift+Z',
        visible: false,
        acceleratorWorksWhenHidden: true,
        enabled: active && state?.canRedo === true,
        click: command('redo'),
      },
      { type: 'separator' },
      {
        id: 'edit.delete',
        label: t('menu.edit.delete'),
        accelerator: 'Delete',
        enabled: active && state?.hasSelection === true,
        click: command('delete'),
      },
      {
        id: 'edit.selectAll',
        label: t('menu.edit.selectAll'),
        accelerator: 'CmdOrCtrl+A',
        enabled: active,
        click: command('selectAll'),
      },
      { type: 'separator' },
      {
        id: 'edit.pageProperties',
        label: t('menu.edit.pageProperties'),
        enabled: active,
        click: command('pageProperties'),
      },
    ],
  };
  const viewSubmenu: MenuItemConstructorOptions[] = [
    {
      id: 'view.zoomFit',
      label: t('menu.view.zoomFit'),
      accelerator: 'CmdOrCtrl+0',
      enabled: active,
      click: command('zoomToFit'),
    },
    {
      id: 'view.zoomIn',
      label: t('menu.view.zoomIn'),
      accelerator: 'CmdOrCtrl+Plus',
      enabled: active,
      click: command('zoomIn'),
    },
    {
      id: 'view.zoomOut',
      label: t('menu.view.zoomOut'),
      accelerator: 'CmdOrCtrl+-',
      enabled: active,
      click: command('zoomOut'),
    },
    { type: 'separator' },
    {
      id: 'view.grid',
      label: t('menu.view.grid'),
      type: 'checkbox',
      checked: state?.gridVisible ?? true,
      accelerator: 'F7',
      enabled: active,
      click: command('toggleGrid'),
    },
    {
      id: 'view.snap',
      label: t('menu.view.snap'),
      type: 'checkbox',
      checked: state?.snapEnabled ?? true,
      accelerator: 'F9',
      enabled: active,
      click: command('toggleSnap'),
    },
    { type: 'separator' },
    { id: 'view.language', label: t('menu.view.language'), submenu: languageItems },
  ];
  if (input.isDev) {
    viewSubmenu.push(
      { type: 'separator' },
      { id: 'view.devtools', label: t('menu.view.toggleDevTools'), role: 'toggleDevTools' },
    );
  }
  return [file, edit, { id: 'view', label: t('menu.view.label'), submenu: viewSubmenu }];
}

export function applyMenu(menuApi: typeof ElectronMenu, input: MenuInput): void {
  menuApi.setApplicationMenu(menuApi.buildFromTemplate(buildMenuTemplate(input)));
}
