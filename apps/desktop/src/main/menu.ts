import type { EditorMenuCommand, EditorMenuState, Language } from '@ecad/core/contracts';
import {
  AutoConnectDefault,
  Shortcuts,
  SupportedLanguages,
  UiZoomLevels,
  type UiZoomLevel,
} from '@ecad/core/contracts';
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
  openManual(): void;
  /** Öffnet das Handbuch beim Tutorial. */
  openTutorial(): void;
  openLogs(): void;
  saveDiagnostics(): void;
  showLicenses(): void;
  showAbout(): void;
  setUiZoom(level: UiZoomLevel): void;
  setAutoConnect(enabled: boolean): void;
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
  readonly uiZoom?: UiZoomLevel;
  readonly autoConnect?: boolean;
}

/** Kürzel kommen nur aus der Tabelle (`shortcuts.ts`, ADR 0080). */
function accelerator(id: string): string {
  const key = Shortcuts.find((entry) => entry.scope === 'menu' && entry.id === id)?.keys[0];
  if (key === undefined) throw new Error(`no shortcut for ${id}`);
  return key;
}

/** Baut die Menüvorlage (rein, ohne Electron-Laufzeit). Menü-IDs werden von E2E-Tests genutzt. */
export function buildMenuTemplate(input: MenuInput): MenuItemConstructorOptions[] {
  const { t, actions } = input;
  const platform = input.platform ?? process.platform;
  const targeted = input.editorState?.menuTarget === true;
  const hasPage = input.editorState?.hasPage !== false;
  const file: MenuItemConstructorOptions = {
    id: 'file',
    label: t('menu.file.label'),
    submenu: [
      {
        id: 'file.new',
        label: t('menu.file.new'),
        accelerator: accelerator('file.new'),
        click: () => {
          actions.newProject();
        },
      },
      {
        id: 'file.open',
        label: t('menu.file.open'),
        accelerator: accelerator('file.open'),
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
        accelerator: accelerator('file.save'),
        enabled: input.hasProject || targeted,
        click: () => {
          // M15: Mit einem Ziel speichert der Klick dessen Dokument und nie das Projekt.
          if (targeted) actions.editorCommand('save');
          else actions.save();
        },
      },
      {
        id: 'file.saveAs',
        label: t('menu.file.saveAs'),
        accelerator: accelerator('file.saveAs'),
        enabled: input.hasProject && !targeted,
        click: () => {
          actions.saveAs();
        },
      },
      {
        id: 'file.close',
        label: t('menu.file.close'),
        accelerator: accelerator('file.close'),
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
        // M15: auch bei freigegebener Revision; Drucken ändert nichts.
        id: 'file.print',
        label: t('menu.file.print'),
        accelerator: accelerator('file.print'),
        enabled: input.hasProject && hasPage,
        click: () => {
          actions.editorCommand('print');
        },
      },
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
        // Außerhalb von Windows bringt die Rolle das übliche Kürzel mit; Beenden fragt über `before-quit` nach.
        ...(platform === 'win32'
          ? {
              click: () => {
                actions.quit();
              },
            }
          : { role: 'quit' as const }),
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
        accelerator: accelerator('edit.undo'),
        enabled: active && state?.canUndo === true,
        click: command('undo'),
      },
      {
        id: 'edit.redo',
        label: stepLabel('menu.edit.redo', state?.redoLabelKey ?? null),
        accelerator: accelerator('edit.redo'),
        enabled: active && state?.canRedo === true,
        click: command('redo'),
      },
      {
        id: 'edit.redoAlt',
        label: t('menu.edit.redo'),
        accelerator: accelerator('edit.redoAlt'),
        visible: false,
        acceleratorWorksWhenHidden: true,
        enabled: active && state?.canRedo === true,
        click: command('redo'),
      },
      { type: 'separator' },
      {
        id: 'edit.cut',
        label: t('menu.edit.cut'),
        accelerator: accelerator('edit.cut'),
        enabled: active && state?.hasSelection === true,
        click: command('cut'),
      },
      {
        id: 'edit.copy',
        label: t('menu.edit.copy'),
        accelerator: accelerator('edit.copy'),
        enabled: active && state?.hasSelection === true,
        click: command('copy'),
      },
      {
        id: 'edit.paste',
        label: t('menu.edit.paste'),
        accelerator: accelerator('edit.paste'),
        enabled: active && state?.canPaste === true,
        click: command('paste'),
      },
      {
        id: 'edit.duplicate',
        label: t('menu.edit.duplicate'),
        accelerator: accelerator('edit.duplicate'),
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
        accelerator: accelerator('edit.delete'),
        enabled: active && state?.hasSelection === true,
        click: command('delete'),
      },
      {
        id: 'edit.deleteAndClose',
        label: t('menu.edit.deleteAndClose'),
        enabled: active && state?.canCloseWires === true,
        click: command('deleteAndCloseWires'),
      },
      {
        id: 'edit.selectAll',
        label: t('menu.edit.selectAll'),
        accelerator: accelerator('edit.selectAll'),
        enabled: active,
        click: command('selectAll'),
      },
      { type: 'separator' },
      {
        id: 'edit.rotate',
        label: t('menu.edit.rotate'),
        accelerator: accelerator('edit.rotate'),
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
        id: 'edit.resetText',
        label: t('menu.edit.resetText'),
        enabled: active && state?.canResetText === true,
        click: command('resetText'),
      },
      {
        id: 'edit.resetAllTexts',
        label: t('menu.edit.resetAllTexts'),
        enabled: active && state?.canResetAllTexts === true,
        click: command('resetAllTexts'),
      },
      { type: 'separator' },
      {
        id: 'edit.properties',
        label: t('menu.edit.properties'),
        accelerator: accelerator('edit.properties'),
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
        accelerator: accelerator('edit.navigateBack'),
        enabled: active && state?.canNavigateBack === true,
        click: command('navigateBack'),
      },
      {
        id: 'edit.navigateForward',
        label: t('menu.edit.navigateForward'),
        accelerator: accelerator('edit.navigateForward'),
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
        accelerator: accelerator('insert.symbol'),
        enabled: active,
        click: command('placeSymbol'),
      },
      {
        id: 'insert.device',
        label: t('menu.insert.device'),
        enabled: active && state?.electricalPage !== false,
        click: command('insertDevice'),
      },
      {
        // M15: an der Freigabesperre fragt das Einsetzen selbst nach, wie bei Symbolen.
        id: 'insert.image',
        label: t('menu.insert.image'),
        enabled: active && state?.hasPage !== false,
        click: command('insertImage'),
      },
      {
        id: 'insert.macro',
        label: t('menu.insert.macro'),
        accelerator: accelerator('insert.macro'),
        enabled: active,
        click: command('manageMacros'),
      },
      { type: 'separator' },
      {
        // Einzeltasten fängt die Zeichenfläche selbst ab (sonst griffen sie auch in Eingabefeldern).
        id: 'insert.wire',
        label: t('menu.insert.wire'),
        accelerator: accelerator('insert.wire'),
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
        // M15: Bibliotheken gehören dem Anwender, nicht dem Projekt: auch ohne offenes Projekt.
        id: 'tools.symbolLibraries',
        label: t('menu.tools.symbolLibraries'),
        click: command('manageSymbolLibraries'),
      },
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
        id: 'tools.suggestArticle',
        label: t('menu.tools.suggestArticle'),
        enabled: active && state?.canSuggestArticle === true,
        click: command('suggestArticle'),
      },
      {
        id: 'tools.swapArticle',
        label: t('menu.tools.swapArticle'),
        enabled: active && state?.canSwapArticle === true,
        click: command('swapArticle'),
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
        accelerator: accelerator('tools.findReplace'),
        enabled: active,
        click: command('findReplace'),
      },
      { type: 'separator' },
      {
        id: 'tools.checkProject',
        label: t('menu.tools.checkProject'),
        accelerator: accelerator('tools.checkProject'),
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
  const zoom = input.uiZoom ?? 100;
  const autoConnect = input.autoConnect ?? AutoConnectDefault;
  const zoomIndex = UiZoomLevels.indexOf(zoom);
  const viewSubmenu: MenuItemConstructorOptions[] = [
    {
      id: 'view.zoomFit',
      label: t('menu.view.zoomFit'),
      accelerator: accelerator('view.zoomFit'),
      enabled: active,
      click: command('zoomToFit'),
    },
    {
      id: 'view.zoomIn',
      label: t('menu.view.zoomIn'),
      accelerator: accelerator('view.zoomIn'),
      enabled: active,
      click: command('zoomIn'),
    },
    {
      id: 'view.zoomOut',
      label: t('menu.view.zoomOut'),
      accelerator: accelerator('view.zoomOut'),
      enabled: active,
      click: command('zoomOut'),
    },
    { type: 'separator' },
    {
      id: 'view.grid',
      label: t('menu.view.grid'),
      type: 'checkbox',
      checked: state?.gridVisible ?? true,
      accelerator: accelerator('view.grid'),
      enabled: active,
      click: command('toggleGrid'),
    },
    {
      id: 'view.snap',
      label: t('menu.view.snap'),
      type: 'checkbox',
      checked: state?.snapEnabled ?? true,
      accelerator: accelerator('view.snap'),
      enabled: active,
      click: command('toggleSnap'),
    },
    {
      // App-Einstellung: Main schaltet selbst (wie den Zoom), auch ohne Projekt.
      id: 'view.autoConnect',
      label: t('menu.view.autoConnect'),
      type: 'checkbox',
      checked: autoConnect,
      click: () => {
        actions.setAutoConnect(!autoConnect);
      },
    },
    { type: 'separator' },
    // Kürzel nur angezeigt: Registriert nähme das Menü die Taste allen anderen weg.
    {
      id: 'view.previousPage',
      label: t('menu.view.previousPage'),
      accelerator: accelerator('view.previousPage'),
      registerAccelerator: false,
      enabled: active && state?.canGoToPreviousPage === true,
      click: command('previousPage'),
    },
    {
      id: 'view.nextPage',
      label: t('menu.view.nextPage'),
      accelerator: accelerator('view.nextPage'),
      registerAccelerator: false,
      enabled: active && state?.canGoToNextPage === true,
      click: command('nextPage'),
    },
    { type: 'separator' },
    // M15: Reiter; mit nur einem tun sie nichts.
    ...(['nextTab', 'previousTab', 'closeTab'] as const).map((tab) => ({
      id: `view.${tab}`,
      label: t(`menu.view.${tab}`),
      accelerator: accelerator(`view.${tab}`),
      enabled: active,
      click: command(tab),
    })),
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
    {
      id: 'view.nextArea',
      label: t('menu.view.nextArea'),
      accelerator: accelerator('view.nextArea'),
      click: command('nextArea'),
    },
    {
      id: 'view.previousArea',
      label: t('menu.view.previousArea'),
      accelerator: accelerator('view.previousArea'),
      click: command('previousArea'),
    },
    { type: 'separator' },
    {
      id: 'view.uiZoomIn',
      label: t('menu.view.uiZoomIn'),
      enabled: zoomIndex < UiZoomLevels.length - 1,
      click: () => {
        actions.setUiZoom(UiZoomLevels[zoomIndex + 1] ?? zoom);
      },
    },
    {
      id: 'view.uiZoomOut',
      label: t('menu.view.uiZoomOut'),
      enabled: zoomIndex > 0,
      click: () => {
        actions.setUiZoom(UiZoomLevels[zoomIndex - 1] ?? zoom);
      },
    },
    {
      id: 'view.uiZoomReset',
      label: t('menu.view.uiZoomReset'),
      enabled: zoom !== 100,
      click: () => {
        actions.setUiZoom(100);
      },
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
  const action = (id: string, run: () => void): MenuItemConstructorOptions => ({
    id,
    label: t(`menu.${id}`),
    click: () => {
      run();
    },
  });
  const help: MenuItemConstructorOptions = {
    id: 'help',
    label: t('menu.help.label'),
    submenu: [
      {
        ...action('help.manual', () => {
          actions.openManual();
        }),
        accelerator: accelerator('help.manual'),
      },
      action('help.tutorial', () => {
        actions.openTutorial();
      }),
      action('help.tour', command('showTour')),
      {
        id: 'help.shortcuts',
        label: t('menu.help.shortcuts'),
        accelerator: accelerator('help.shortcuts'),
        click: command('showShortcuts'),
      },
      { type: 'separator' },
      action('help.openLogs', () => {
        actions.openLogs();
      }),
      action('help.diagnostics', () => {
        actions.saveDiagnostics();
      }),
      { type: 'separator' },
      action('help.licenses', () => {
        actions.showLicenses();
      }),
      action('help.about', () => {
        actions.showAbout();
      }),
    ],
  };
  return [
    file,
    edit,
    insert,
    tools,
    reports,
    { id: 'view', label: t('menu.view.label'), submenu: viewSubmenu },
    help,
  ];
}

export function applyMenu(menuApi: typeof ElectronMenu, input: MenuInput): void {
  menuApi.setApplicationMenu(menuApi.buildFromTemplate(buildMenuTemplate(input)));
}
