import type { EditorMenuCommand, EditorMenuState, Language } from '@ecad/core/contracts';
import { SupportedLanguages } from '@ecad/core/contracts';
import { PluginLabelMarker } from '../shared/pluginLabel';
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
        id: 'file.export',
        label: t('menu.file.export.label'),
        submenu: (
          [
            ['projectPdf', 'exportProjectPdf'],
            ['pages', 'exportPages'],
            ['labels', 'exportLabels'],
            ['json', 'exportProjectJson'],
          ] as const
        ).map(([name, id]) => ({
          id: `file.export.${name}`,
          label: t(`menu.file.export.${name}`),
          enabled: input.hasProject,
          click: () => {
            actions.editorCommand(id);
          },
        })),
      },
      {
        id: 'file.import',
        label: t('menu.file.import.label'),
        submenu: (
          [
            ['dxf', 'importDxf'],
            ['labels', 'importLabels'],
            ['json', 'importProjectJson'],
          ] as const
        ).map(([name, id]) => ({
          id: `file.import.${name}`,
          label: t(`menu.file.import.${name}`),
          // Der JSON-Import legt ein Projekt an und geht deshalb auch ohne offenes.
          enabled: id === 'importProjectJson' || input.hasProject,
          click: () => {
            actions.editorCommand(id);
          },
        })),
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
  const stepLabel = (base: string, labelKey: string | null): string => {
    if (labelKey === null) return t(base);
    // M11: freier Text eines Plugins bleibt, wie er ist (nie als Schlüssel lesen); `&` ist im Menü Sonderzeichen.
    const label = labelKey.startsWith(PluginLabelMarker)
      ? labelKey.slice(PluginLabelMarker.length).replaceAll('&', '&&')
      : t(labelKey);
    return t(`${base}With`, { label });
  };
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
        id: 'edit.cut',
        label: t('menu.edit.cut'),
        accelerator: 'CmdOrCtrl+X',
        enabled: active && state?.hasSelection === true,
        click: command('cut'),
      },
      {
        id: 'edit.copy',
        label: t('menu.edit.copy'),
        accelerator: 'CmdOrCtrl+C',
        enabled: active && state?.hasSelection === true,
        click: command('copy'),
      },
      {
        id: 'edit.paste',
        label: t('menu.edit.paste'),
        accelerator: 'CmdOrCtrl+V',
        enabled: active && state?.canPaste === true,
        click: command('paste'),
      },
      {
        id: 'edit.duplicate',
        label: t('menu.edit.duplicate'),
        accelerator: 'CmdOrCtrl+D',
        enabled: active && state?.hasSelection === true,
        click: command('duplicate'),
      },
      {
        id: 'edit.createMacro',
        label: t('menu.edit.createMacro'),
        enabled: active && state?.hasSelection === true,
        click: command('createMacro'),
      },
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
        id: 'edit.rotate',
        label: t('menu.edit.rotate'),
        accelerator: 'CmdOrCtrl+R',
        enabled: active && state?.canTransform === true,
        click: command('rotate'),
      },
      {
        id: 'edit.mirrorHorizontal',
        label: t('menu.edit.mirrorHorizontal'),
        enabled: active && state?.canTransform === true,
        click: command('mirrorHorizontal'),
      },
      {
        id: 'edit.mirrorVertical',
        label: t('menu.edit.mirrorVertical'),
        enabled: active && state?.canTransform === true,
        click: command('mirrorVertical'),
      },
      { type: 'separator' },
      {
        id: 'edit.properties',
        label: t('menu.edit.properties'),
        accelerator: 'Alt+Return',
        enabled: active && state?.hasSelection === true,
        click: command('properties'),
      },
      {
        id: 'edit.renumberDevices',
        label: t('menu.edit.renumberDevices'),
        enabled: active && state?.hasDeviceSelection === true,
        click: command('renumberDevices'),
      },
      {
        id: 'edit.rerouteWires',
        label: t('menu.edit.rerouteWires'),
        enabled: active && state?.hasWireSelection === true,
        click: command('rerouteWires'),
      },
      {
        id: 'edit.assignCableCores',
        label: t('menu.edit.assignCableCores'),
        enabled: active && state?.hasWireSelection === true,
        click: command('assignCableCores'),
      },
      { type: 'separator' },
      {
        id: 'edit.assignPlcChannel',
        label: t('menu.edit.assignPlcChannel'),
        enabled: active && (state?.hasSelection ?? false),
        click: command('assignPlcChannel'),
      },
      {
        id: 'edit.followCrossReference',
        label: t('menu.edit.followCrossReference'),
        enabled: active && state?.canFollowCrossReference === true,
        click: command('followCrossReference'),
      },
      {
        id: 'edit.navigateBack',
        label: t('menu.edit.navigateBack'),
        accelerator: 'Alt+Left',
        enabled: active && state?.canNavigateBack === true,
        click: command('navigateBack'),
      },
      {
        id: 'edit.navigateForward',
        label: t('menu.edit.navigateForward'),
        accelerator: 'Alt+Right',
        enabled: active && state?.canNavigateForward === true,
        click: command('navigateForward'),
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
  const insert: MenuItemConstructorOptions = {
    id: 'insert',
    label: t('menu.insert.label'),
    submenu: [
      {
        id: 'insert.symbol',
        label: t('menu.insert.symbol'),
        accelerator: 'CmdOrCtrl+I',
        enabled: active,
        click: command('placeSymbol'),
      },
      {
        id: 'insert.macro',
        label: t('menu.insert.macro'),
        accelerator: 'CmdOrCtrl+M',
        enabled: active,
        click: command('manageMacros'),
      },
      { type: 'separator' },
      {
        // Einzeltasten fängt die Zeichenfläche selbst ab (sonst griffen sie auch in Eingabefeldern).
        id: 'insert.wire',
        label: t('menu.insert.wire'),
        accelerator: 'L',
        registerAccelerator: false,
        enabled: active,
        click: command('drawWire'),
      },
      {
        id: 'insert.potentialConnector',
        label: t('menu.insert.potentialConnector'),
        enabled: active && state?.electricalPage !== false,
        click: command('placePotentialConnector'),
      },
      {
        id: 'insert.continuation',
        label: t('menu.insert.continuation'),
        enabled: active,
        click: command('placeContinuation'),
      },
      { type: 'separator' },
      {
        id: 'insert.terminal',
        label: t('menu.insert.terminal'),
        enabled: active && state?.electricalPage !== false,
        click: command('placeTerminal'),
      },
      {
        id: 'insert.cableDefinition',
        label: t('menu.insert.cableDefinition'),
        enabled: active && state?.electricalPage !== false,
        click: command('placeCableDefinition'),
      },
    ],
  };
  const tools: MenuItemConstructorOptions = {
    id: 'tools',
    label: t('menu.tools.label'),
    submenu: [
      {
        id: 'tools.managePlugins',
        label: t('menu.tools.managePlugins'),
        enabled: active,
        click: command('managePlugins'),
      },
      {
        id: 'tools.manageScripts',
        label: t('menu.tools.manageScripts'),
        enabled: active,
        click: command('manageScripts'),
      },
      { type: 'separator' },
      {
        id: 'tools.symbolEditor',
        label: t('menu.tools.symbolEditor'),
        enabled: active,
        click: command('symbolEditor'),
      },
      { type: 'separator' },
      {
        id: 'tools.importSymbolLibrary',
        label: t('menu.tools.importSymbolLibrary'),
        click: command('importSymbolLibrary'),
      },
      {
        id: 'tools.exportSymbolLibrary',
        label: t('menu.tools.exportSymbolLibrary'),
        enabled: active,
        click: command('exportSymbolLibrary'),
      },
      { type: 'separator' },
      {
        id: 'tools.updateSymbolsFromLibrary',
        label: t('menu.tools.updateSymbolsFromLibrary'),
        enabled: active,
        click: command('updateSymbolsFromLibrary'),
      },
      { type: 'separator' },
      {
        id: 'tools.managePotentials',
        label: t('menu.tools.managePotentials'),
        enabled: active,
        click: command('managePotentials'),
      },
      {
        id: 'tools.numberWires',
        label: t('menu.tools.numberWires'),
        enabled: active,
        click: command('numberWires'),
      },
      {
        id: 'tools.exportNetlist',
        label: t('menu.tools.exportNetlist'),
        enabled: active,
        click: command('exportNetlist'),
      },
      { type: 'separator' },
      {
        id: 'tools.manageTerminalStrips',
        label: t('menu.tools.manageTerminalStrips'),
        enabled: active,
        click: command('manageTerminalStrips'),
      },
      {
        id: 'tools.manageTerminalTypes',
        label: t('menu.tools.manageTerminalTypes'),
        enabled: active,
        click: command('manageTerminalTypes'),
      },
      {
        id: 'tools.manageCables',
        label: t('menu.tools.manageCables'),
        enabled: active,
        click: command('manageCables'),
      },
      {
        id: 'tools.manageCableTypes',
        label: t('menu.tools.manageCableTypes'),
        enabled: active,
        click: command('manageCableTypes'),
      },
      { type: 'separator' },
      // M7: SPS und Bus (Export/Import liefert T7)
      {
        id: 'tools.managePlc',
        label: t('menu.tools.managePlc'),
        enabled: active,
        click: command('managePlc'),
      },
      {
        id: 'tools.exportPlc',
        label: t('menu.tools.exportPlc'),
        enabled: active,
        click: command('exportPlc'),
      },
      {
        id: 'tools.importPlc',
        label: t('menu.tools.importPlc'),
        enabled: active,
        click: command('importPlc'),
      },
      { type: 'separator' },
      // M8: Schaltschrankaufbau (PDF-Export liefert T9)
      {
        id: 'tools.manageCabinets',
        label: t('menu.tools.manageCabinets'),
        enabled: active,
        click: command('manageCabinets'),
      },
      {
        id: 'tools.createCabinetLayoutPage',
        label: t('menu.tools.createCabinetLayoutPage'),
        enabled: active,
        click: command('createCabinetLayoutPage'),
      },
      {
        id: 'tools.exportCabinetPlanPdf',
        label: t('menu.tools.exportCabinetPlanPdf'),
        enabled: active,
        click: command('exportCabinetPlanPdf'),
      },
      { type: 'separator' },
      // M6: Artikel (Fenster liefert T10)
      {
        id: 'tools.manageArticleLibrary',
        label: t('menu.tools.manageArticleLibrary'),
        enabled: active,
        click: command('manageArticleLibrary'),
      },
      {
        id: 'tools.importArticles',
        label: t('menu.tools.importArticles'),
        enabled: active,
        click: command('importArticles'),
      },
      {
        id: 'tools.manageProjectArticles',
        label: t('menu.tools.manageProjectArticles'),
        enabled: active,
        click: command('manageProjectArticles'),
      },
      {
        id: 'tools.assignArticles',
        label: t('menu.tools.assignArticles'),
        enabled: active,
        click: command('assignArticles'),
      },
      {
        id: 'tools.updateArticlesFromLibrary',
        label: t('menu.tools.updateArticlesFromLibrary'),
        enabled: active,
        click: command('updateArticlesFromLibrary'),
      },
      { type: 'separator' },
      {
        id: 'tools.findReplace',
        label: t('menu.tools.findReplace'),
        accelerator: 'CmdOrCtrl+Shift+F',
        enabled: active,
        click: command('findReplace'),
      },
      { type: 'separator' },
      {
        id: 'tools.checkProject',
        label: t('menu.tools.checkProject'),
        enabled: active,
        click: command('checkProject'),
      },
      {
        id: 'tools.ruleSettings',
        label: t('menu.tools.ruleSettings'),
        enabled: active,
        click: command('ruleSettings'),
      },
      {
        id: 'tools.manageRevisions',
        label: t('menu.tools.manageRevisions'),
        enabled: active,
        click: command('manageRevisions'),
      },
      {
        id: 'tools.manageTranslations',
        label: t('menu.tools.manageTranslations'),
        enabled: active,
        click: command('manageTranslations'),
      },
    ],
  };
  // M5: Berichte (Fenster und Export liefert T11; das Menü gehört zur Bearbeitungsoberfläche, T10)
  const reports: MenuItemConstructorOptions = {
    id: 'reports',
    label: t('menu.reports.label'),
    submenu: [
      {
        id: 'reports.show',
        label: t('menu.reports.show'),
        enabled: active,
        click: command('showReports'),
      },
      { type: 'separator' },
      {
        id: 'reports.exportPdf',
        label: t('menu.reports.exportPdf'),
        enabled: active,
        click: command('exportReportPdf'),
      },
      {
        id: 'reports.exportCsv',
        label: t('menu.reports.exportCsv'),
        enabled: active,
        click: command('exportReportCsv'),
      },
      { type: 'separator' },
      {
        id: 'reports.manageDefinitions',
        label: t('menu.reports.manageDefinitions'),
        enabled: active,
        click: command('manageReportDefinitions'),
      },
      {
        id: 'reports.manageTemplates',
        label: t('menu.reports.manageTemplates'),
        enabled: active,
        click: command('manageReportTemplates'),
      },
      {
        id: 'reports.createDefaults',
        label: t('menu.reports.createDefaults'),
        enabled: active,
        click: command('createDefaultReports'),
      },
      {
        id: 'reports.exportPagesPdf',
        label: t('menu.reports.exportPagesPdf'),
        enabled: active,
        click: command('exportReportPagesPdf'),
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
    {
      id: 'view.wireColors',
      label: t('menu.view.wireColors'),
      type: 'checkbox',
      checked: state?.wireColorsVisible === true,
      enabled: active,
      click: command('toggleWireColors'),
    },
    {
      id: 'view.highlightNet',
      label: t('menu.view.highlightNet'),
      enabled: active,
      click: command('highlightNet'),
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
  return [
    file,
    edit,
    insert,
    tools,
    reports,
    { id: 'view', label: t('menu.view.label'), submenu: viewSubmenu },
  ];
}

export function applyMenu(menuApi: typeof ElectronMenu, input: MenuInput): void {
  menuApi.setApplicationMenu(menuApi.buildFromTemplate(buildMenuTemplate(input)));
}
