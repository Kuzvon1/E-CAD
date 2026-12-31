/* eslint-disable @typescript-eslint/unbound-method -- vi.fn()-Mocks */
import {
  ArticleFunctionMenuCommands,
  ArticleMenuCommands,
  AutoConnectDefault,
  DrawingAidsMenuCommands,
  DeliveryMenuCommands,
  Shortcuts,
  EditorMenuCommands,
  type EditorMenuState,
  ExchangeMenuCommands,
  ExtensionMenuCommands,
  SupportedLanguages,
  PlcMenuCommands,
  CabinetMenuCommands,
  TerminalCableMenuCommands,
} from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createMainI18n } from './i18n/mainI18n';
import { buildMenuTemplate, type MenuActions } from './menu';

function actions(): MenuActions {
  return {
    newProject: vi.fn(),
    newFromTemplate: vi.fn(),
    open: vi.fn(),
    save: vi.fn(),
    saveAs: vi.fn(),
    closeProject: vi.fn(),
    quit: vi.fn(),
    setLanguage: vi.fn(),
    editorCommand: vi.fn(),
    openManual: vi.fn(),
    openTutorial: vi.fn(),
    openLogs: vi.fn(),
    saveDiagnostics: vi.fn(),
    showLicenses: vi.fn(),
    showAbout: vi.fn(),
    setUiZoom: vi.fn(),
    setAutoConnect: vi.fn(),
  };
}

function find(
  items: unknown[],
  id: string,
):
  | {
      id?: string;
      label?: string;
      accelerator?: string;
      enabled?: boolean;
      click?: () => void;
      checked?: boolean;
      type?: string;
      registerAccelerator?: boolean;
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

  it('Bearbeiten-Menü: Beschriftung und Aktivierung folgen dem Editorzustand', () => {
    const i18n = createMainI18n('de');
    const a = actions();
    const base = { t: i18n.t, language: 'de' as const, hasProject: true, actions: a, isDev: false };
    const without = buildMenuTemplate(base);
    expect(find(without, 'edit.undo')).toMatchObject({ label: 'Rückgängig', enabled: false });
    expect(find(without, 'edit.undo')?.accelerator).toBe('CmdOrCtrl+Z');
    expect(find(without, 'edit.redo')?.accelerator).toBe('CmdOrCtrl+Y');
    expect(find(without, 'edit.delete')).toMatchObject({ accelerator: 'Delete', enabled: false });
    const withState = buildMenuTemplate({
      ...base,
      editorState: {
        canUndo: true,
        canRedo: true,
        undoLabelKey: 'commands.drawLine',
        redoLabelKey: 'commands.moveObjects',
        hasSelection: true,
        gridVisible: false,
        snapEnabled: true,
      },
    });
    expect(find(withState, 'edit.undo')).toMatchObject({
      label: 'Rückgängig: Linie zeichnen',
      enabled: true,
    });
    expect(find(withState, 'edit.redo')?.label).toBe('Wiederholen: Objekte verschieben');
    expect(find(withState, 'edit.delete')?.enabled).toBe(true);
    expect(find(withState, 'view.grid')).toMatchObject({ checked: false, accelerator: 'F7' });
    expect(find(withState, 'view.snap')).toMatchObject({ checked: true, accelerator: 'F9' });
    find(withState, 'edit.undo')?.click?.();
    find(withState, 'edit.redoAlt')?.click?.();
    expect(a.editorCommand).toHaveBeenNthCalledWith(1, 'undo');
    expect(a.editorCommand).toHaveBeenNthCalledWith(2, 'redo');
  });

  it('jeder Menübefehl der Erweiterungen aus dem Contract hat einen Eintrag (Review M11 N9)', () => {
    const a = actions();
    const tpl = buildMenuTemplate({
      t: createMainI18n('de').t,
      language: 'de',
      hasProject: true,
      actions: a,
      isDev: false,
    });
    for (const id of [
      'edit.createMacro',
      'insert.macro',
      'tools.managePlugins',
      'tools.manageScripts',
    ]) {
      find(tpl, id)?.click?.();
    }
    expect(vi.mocked(a.editorCommand).mock.calls.map(([c]) => c)).toEqual([
      ...ExtensionMenuCommands,
    ]);
    expect(EditorMenuCommands).toEqual(expect.arrayContaining([...ExtensionMenuCommands]));
  });

  it('Bearbeiten und Ansicht sind ohne Projekt deaktiviert', () => {
    const i18n = createMainI18n('de');
    const tpl = buildMenuTemplate({
      t: i18n.t,
      language: 'de',
      hasProject: false,
      actions: actions(),
      isDev: false,
    });
    for (const id of ['edit.undo', 'edit.selectAll', 'view.zoomFit', 'file.projectProperties']) {
      expect(find(tpl, id)?.enabled).toBe(false);
    }
  });
  it('M2: Bearbeiten-, Einfügen- und Extras-Menü mit Kürzeln und Zustand', () => {
    const i18n = createMainI18n('de');
    const act = actions();
    const base = {
      t: i18n.t,
      language: 'de' as const,
      hasProject: true,
      actions: act,
      isDev: false,
      platform: 'win32' as const,
    };
    const state = {
      canUndo: false,
      canRedo: false,
      undoLabelKey: null,
      redoLabelKey: null,
      hasSelection: true,
      gridVisible: true,
      snapEnabled: true,
    };
    const tpl = buildMenuTemplate({ ...base, editorState: state });
    expect(find(tpl, 'edit.cut')).toMatchObject({ accelerator: 'CmdOrCtrl+X', enabled: true });
    expect(find(tpl, 'edit.copy')).toMatchObject({ accelerator: 'CmdOrCtrl+C', enabled: true });
    expect(find(tpl, 'edit.paste')).toMatchObject({ accelerator: 'CmdOrCtrl+V', enabled: false });
    expect(find(tpl, 'edit.duplicate')).toMatchObject({ accelerator: 'CmdOrCtrl+D' });
    expect(find(tpl, 'edit.properties')).toMatchObject({
      accelerator: 'Alt+Return',
      enabled: true,
    });
    expect(find(tpl, 'edit.rotate')?.enabled).toBe(false);
    expect(find(tpl, 'edit.renumberDevices')?.enabled).toBe(false);
    expect(find(tpl, 'insert.symbol')).toMatchObject({ accelerator: 'CmdOrCtrl+I', enabled: true });
    expect(find(tpl, 'tools.symbolEditor')?.enabled).toBe(true);

    const enabled = buildMenuTemplate({
      ...base,
      editorState: { ...state, canPaste: true, canTransform: true, hasDeviceSelection: true },
    });
    expect(find(enabled, 'edit.paste')?.enabled).toBe(true);
    for (const id of ['edit.rotate', 'edit.mirrorHorizontal', 'edit.mirrorVertical']) {
      expect(find(enabled, id)?.enabled).toBe(true);
    }
    expect(find(enabled, 'edit.renumberDevices')?.enabled).toBe(true);

    find(enabled, 'edit.mirrorVertical')?.click?.();
    find(enabled, 'tools.importSymbolLibrary')?.click?.();
    find(enabled, 'tools.updateSymbolsFromLibrary')?.click?.();
    expect(act.editorCommand).toHaveBeenCalledWith('mirrorVertical');
    expect(act.editorCommand).toHaveBeenCalledWith('importSymbolLibrary');
    expect(act.editorCommand).toHaveBeenCalledWith('updateSymbolsFromLibrary');

    const noProject = buildMenuTemplate({ ...base, hasProject: false });
    expect(find(noProject, 'insert.symbol')?.enabled).toBe(false);
    expect(find(noProject, 'tools.exportSymbolLibrary')?.enabled).toBe(false);
    expect(find(noProject, 'tools.importSymbolLibrary')?.enabled).toBeUndefined();
  });

  it('M3: Leitungen, Verbinder, Potenziale, Aderfarbe, Netz und Netzliste', () => {
    const i18n = createMainI18n('de');
    const act = actions();
    const base = {
      t: i18n.t,
      language: 'de' as const,
      hasProject: true,
      actions: act,
      isDev: false,
      platform: 'win32' as const,
    };
    const state = {
      canUndo: false,
      canRedo: false,
      undoLabelKey: null,
      redoLabelKey: null,
      hasSelection: true,
      gridVisible: true,
      snapEnabled: true,
    };
    const tpl = buildMenuTemplate({ ...base, editorState: state });
    // Einzeltaste nur angezeigt, nicht registriert (Eingabefelder bleiben frei)
    expect(find(tpl, 'insert.wire')).toMatchObject({
      label: 'Leitung',
      accelerator: 'L',
      registerAccelerator: false,
      enabled: true,
    });
    expect(find(tpl, 'edit.rerouteWires')?.enabled).toBe(false);
    expect(find(tpl, 'view.wireColors')).toMatchObject({ type: 'checkbox', checked: false });
    const wires = buildMenuTemplate({
      ...base,
      editorState: { ...state, hasWireSelection: true, wireColorsVisible: true },
    });
    expect(find(wires, 'edit.rerouteWires')?.enabled).toBe(true);
    expect(find(wires, 'view.wireColors')?.checked).toBe(true);
    const ids = [
      ['insert.wire', 'drawWire'],
      ['insert.potentialConnector', 'placePotentialConnector'],
      ['insert.continuation', 'placeContinuation'],
      ['edit.rerouteWires', 'rerouteWires'],
      ['tools.numberWires', 'numberWires'],
      ['view.wireColors', 'toggleWireColors'],
      ['view.highlightNet', 'highlightNet'],
      ['tools.managePotentials', 'managePotentials'],
      ['tools.exportNetlist', 'exportNetlist'],
      ['tools.checkProject', 'checkProject'],
    ] as const;
    for (const [id, command] of ids) {
      find(wires, id)?.click?.();
      expect(act.editorCommand).toHaveBeenLastCalledWith(command);
    }
    const noProject = buildMenuTemplate({ ...base, hasProject: false });
    for (const [id] of ids) expect(find(noProject, id)?.enabled, id).toBe(false);
  });

  it('M4: Querverweis folgen und Verlauf Zurück/Vor folgen dem Editorzustand', () => {
    const act = actions();
    const base = {
      t: (key: string) => key,
      language: 'de' as const,
      hasProject: true,
      actions: act,
      isDev: false,
    };
    const state = {
      canUndo: false,
      canRedo: false,
      undoLabelKey: null,
      redoLabelKey: null,
      hasSelection: false,
      gridVisible: true,
      snapEnabled: true,
    };
    const off = buildMenuTemplate({ ...base, editorState: state });
    for (const id of ['edit.followCrossReference', 'edit.navigateBack', 'edit.navigateForward']) {
      expect(find(off, id)?.enabled, id).toBe(false);
    }
    const on = buildMenuTemplate({
      ...base,
      editorState: {
        ...state,
        canFollowCrossReference: true,
        canNavigateBack: true,
        canNavigateForward: true,
      },
    });
    expect(find(on, 'edit.navigateBack')).toMatchObject({ accelerator: 'Alt+Left', enabled: true });
    expect(find(on, 'edit.navigateForward')).toMatchObject({
      accelerator: 'Alt+Right',
      enabled: true,
    });
    const ids = [
      ['edit.followCrossReference', 'followCrossReference'],
      ['edit.navigateBack', 'navigateBack'],
      ['edit.navigateForward', 'navigateForward'],
    ] as const;
    for (const [id, command] of ids) {
      expect(find(on, id)?.enabled, id).toBe(true);
      find(on, id)?.click?.();
      expect(act.editorCommand).toHaveBeenLastCalledWith(command);
    }
    const noProject = buildMenuTemplate({
      ...base,
      hasProject: false,
      editorState: { ...state, canNavigateBack: true },
    });
    expect(find(noProject, 'edit.navigateBack')?.enabled).toBe(false);
  });

  it('M5: Klemmen, Kabel und Berichte lösen alle TerminalCableMenuCommands aus', () => {
    const i18n = createMainI18n('de');
    const act = actions();
    const base = {
      t: i18n.t,
      language: 'de' as const,
      hasProject: true,
      actions: act,
      isDev: false,
      platform: 'win32' as const,
    };
    const state = {
      canUndo: false,
      canRedo: false,
      undoLabelKey: null,
      redoLabelKey: null,
      hasSelection: true,
      gridVisible: true,
      snapEnabled: true,
    };
    const off = buildMenuTemplate({ ...base, editorState: state });
    expect(find(off, 'edit.assignCableCores')?.enabled).toBe(false);
    expect(find(off, 'reports')).toMatchObject({ label: 'Berichte' });
    expect(find(off, 'tools.manageTerminalStrips')?.label).toBe('Klemmenleisten und Stecker …');
    const tpl = buildMenuTemplate({ ...base, editorState: { ...state, hasWireSelection: true } });
    const ids = [
      ['tools.manageTerminalStrips', 'manageTerminalStrips'],
      ['tools.manageTerminalTypes', 'manageTerminalTypes'],
      ['insert.terminal', 'placeTerminal'],
      ['tools.manageCables', 'manageCables'],
      ['tools.manageCableTypes', 'manageCableTypes'],
      ['insert.cableDefinition', 'placeCableDefinition'],
      ['edit.assignCableCores', 'assignCableCores'],
      ['reports.show', 'showReports'],
      ['reports.exportPdf', 'exportReportPdf'],
      ['reports.exportCsv', 'exportReportCsv'],
    ] as const;
    expect(ids.map(([, c]) => c).sort()).toEqual([...TerminalCableMenuCommands].sort());
    for (const [id, command] of ids) {
      expect(find(tpl, id)?.enabled, id).toBe(true);
      expect(find(tpl, id)?.label, id).not.toBe('');
      find(tpl, id)?.click?.();
      expect(act.editorCommand).toHaveBeenLastCalledWith(command);
    }
    const noProject = buildMenuTemplate({ ...base, hasProject: false });
    for (const [id] of ids) expect(find(noProject, id)?.enabled, id).toBe(false);
  });

  it('M6: Artikel-, Berichts- und Suchbefehle sind im Menü und lösen den Editorbefehl aus', () => {
    const i18n = createMainI18n('de');
    const act = actions();
    const tpl = buildMenuTemplate({
      t: i18n.t,
      language: 'de',
      hasProject: true,
      actions: act,
      isDev: false,
      platform: 'win32',
      editorState: {
        canUndo: false,
        canRedo: false,
        undoLabelKey: null,
        redoLabelKey: null,
        hasSelection: false,
        gridVisible: true,
        snapEnabled: true,
      },
    });
    const ids = [
      ['tools.manageArticleLibrary', 'manageArticleLibrary'],
      ['tools.importArticles', 'importArticles'],
      ['tools.manageProjectArticles', 'manageProjectArticles'],
      ['tools.assignArticles', 'assignArticles'],
      ['tools.updateArticlesFromLibrary', 'updateArticlesFromLibrary'],
      ['tools.findReplace', 'findReplace'],
      ['reports.manageDefinitions', 'manageReportDefinitions'],
      ['reports.manageTemplates', 'manageReportTemplates'],
      ['reports.createDefaults', 'createDefaultReports'],
      ['reports.exportPagesPdf', 'exportReportPagesPdf'],
    ] as const;
    expect(ids.map(([, c]) => c).sort()).toEqual([...ArticleMenuCommands].sort());
    for (const [id, command] of ids) {
      expect(find(tpl, id)?.label, id).not.toBe('');
      find(tpl, id)?.click?.();
      expect(act.editorCommand).toHaveBeenLastCalledWith(command);
    }
    expect(find(tpl, 'tools.findReplace')?.accelerator).toBe('CmdOrCtrl+Shift+F');
  });

  it('M14: Gerät auf elektrischen Seiten, Vorschlag und Tausch nur bei passender Auswahl', () => {
    const i18n = createMainI18n('de');
    const act = actions();
    const base = {
      canUndo: false,
      canRedo: false,
      undoLabelKey: null,
      redoLabelKey: null,
      hasSelection: true,
      gridVisible: true,
      snapEnabled: true,
      hasDeviceSelection: true,
    };
    const template = (editorState?: Partial<EditorMenuState>) =>
      buildMenuTemplate({
        t: i18n.t,
        language: 'de',
        hasProject: true,
        actions: act,
        isDev: false,
        platform: 'win32',
        ...(editorState === undefined ? {} : { editorState: { ...base, ...editorState } }),
      });
    const ids = [
      ['insert.device', 'insertDevice', 'Gerät …'],
      ['tools.suggestArticle', 'suggestArticle', 'Artikel vorschlagen …'],
      ['tools.swapArticle', 'swapArticle', 'Artikel tauschen …'],
    ] as const;
    expect(ids.map(([, c]) => c)).toEqual([...ArticleFunctionMenuCommands]);
    const enabled = (editorState?: Partial<EditorMenuState>) => {
      const tpl = template(editorState);
      return ids.map(([id]) => find(tpl, id)?.enabled);
    };
    expect(enabled()).toEqual([true, false, false]);
    expect(enabled({})).toEqual([true, false, false]);
    expect(enabled({ canSuggestArticle: true })).toEqual([true, true, false]);
    expect(enabled({ canSuggestArticle: true, canSwapArticle: true })).toEqual([true, true, true]);
    expect(enabled({ electricalPage: false })).toEqual([false, false, false]);
    for (const [id, command, label] of ids) {
      expect(find(template(), id)?.label).toBe(label);
      find(template(), id)?.click?.();
      expect(act.editorCommand).toHaveBeenLastCalledWith(command);
    }
  });

  it('M7: SPS-Befehle lösen alle PlcMenuCommands aus', () => {
    const i18n = createMainI18n('de');
    const act = actions();
    const base = {
      t: i18n.t,
      language: 'de' as const,
      hasProject: true,
      actions: act,
      isDev: false,
      platform: 'win32' as const,
    };
    const tpl = buildMenuTemplate({
      ...base,
      editorState: {
        canUndo: false,
        canRedo: false,
        undoLabelKey: null,
        redoLabelKey: null,
        hasSelection: true,
        gridVisible: true,
        snapEnabled: true,
      },
    });
    const ids = [
      ['tools.managePlc', 'managePlc'],
      ['edit.assignPlcChannel', 'assignPlcChannel'],
      ['tools.exportPlc', 'exportPlc'],
      ['tools.importPlc', 'importPlc'],
    ] as const;
    expect(ids.map(([, c]) => c).sort()).toEqual([...PlcMenuCommands].sort());
    for (const [id, command] of ids) {
      expect(find(tpl, id)?.enabled, id).toBe(true);
      find(tpl, id)?.click?.();
      expect(act.editorCommand).toHaveBeenLastCalledWith(command);
    }
    expect(find(tpl, 'tools.managePlc')?.label).toBe('SPS und Bus …');
    const noProject = buildMenuTemplate({ ...base, hasProject: false });
    for (const [id] of ids) expect(find(noProject, id)?.enabled, id).toBe(false);
  });

  it('M8: Schrankbefehle lösen alle CabinetMenuCommands aus', () => {
    const i18n = createMainI18n('de');
    const act = actions();
    const base = {
      t: i18n.t,
      language: 'de' as const,
      hasProject: true,
      actions: act,
      isDev: false,
      platform: 'win32' as const,
    };
    const tpl = buildMenuTemplate(base);
    expect(CabinetMenuCommands.map((c) => `tools.${c}`)).toHaveLength(3);
    for (const command of CabinetMenuCommands) {
      expect(find(tpl, `tools.${command}`)?.enabled, command).toBe(true);
      find(tpl, `tools.${command}`)?.click?.();
      expect(act.editorCommand).toHaveBeenLastCalledWith(command);
    }
    expect(find(tpl, 'tools.manageCabinets')?.label).toBe('Schaltschrankaufbau …');
    const noProject = buildMenuTemplate({ ...base, hasProject: false });
    for (const command of CabinetMenuCommands) {
      expect(find(noProject, `tools.${command}`)?.enabled, command).toBe(false);
    }
  });
});

describe('Import und Export (M9)', () => {
  const build = (hasProject: boolean, language: 'de' | 'en' = 'de') => {
    const a = actions();
    const tpl = buildMenuTemplate({
      t: createMainI18n(language).t,
      language,
      hasProject,
      actions: a,
      isDev: false,
      platform: 'win32',
    });
    return { a, tpl };
  };

  it('Untermenüs „Exportieren“ und „Importieren“ lösen die Befehle aus', () => {
    const { a, tpl } = build(true);
    expect(find(tpl, 'file.export')).toMatchObject({ label: 'Exportieren' });
    expect(find(tpl, 'file.import')).toMatchObject({ label: 'Importieren' });
    const ids = [
      'file.export.projectPdf',
      'file.export.pages',
      'file.export.labels',
      'file.export.json',
      'file.import.dxf',
      'file.import.labels',
      'file.import.json',
    ];
    for (const id of ids) {
      expect(find(tpl, id)).toMatchObject({ enabled: true });
      find(tpl, id)?.click?.();
    }
    const commands = vi.mocked(a.editorCommand).mock.calls.map(([c]) => c);
    expect(commands).toEqual([
      'exportProjectPdf',
      'exportPages',
      'exportLabels',
      'exportProjectJson',
      'importDxf',
      'importLabels',
      'importProjectJson',
    ]);
    expect([...commands].sort()).toEqual([...ExchangeMenuCommands].sort());
  });

  it('ohne Projekt geht nur der JSON-Import', () => {
    const { tpl } = build(false, 'en');
    for (const id of ['file.export.projectPdf', 'file.export.json', 'file.import.dxf']) {
      expect(find(tpl, id)).toMatchObject({ enabled: false });
    }
    expect(find(tpl, 'file.import.json')).toMatchObject({ enabled: true });
  });
});

describe('M12: Kürzel, Hilfe, Zoom', () => {
  const template = (uiZoom: 80 | 100 | 200, platform: NodeJS.Platform, a = actions()) =>
    buildMenuTemplate({
      t: createMainI18n('de').t,
      language: 'de',
      hasProject: true,
      actions: a,
      isDev: false,
      platform,
      uiZoom,
    });
  interface Item {
    id?: string;
    accelerator?: string;
    submenu?: Item[];
  }
  const all = (items: Item[]): Item[] =>
    items.flatMap((item) => [item, ...all(item.submenu ?? [])]);

  it.each(['win32', 'linux', 'darwin'] as const)(
    'jedes Menükürzel stammt aus der Tabelle und jeder Eintrag der Tabelle hat es (%s)',
    (platform) => {
      const used = all(template(100, platform) as Item[])
        .filter((item) => item.accelerator !== undefined)
        .map((item) => [item.id, item.accelerator]);
      const table = Shortcuts.filter((entry) => entry.scope === 'menu').map((entry) => [
        entry.id,
        entry.keys[0],
      ]);
      expect(used.sort()).toEqual(table.sort());
    },
  );

  it('Menü „Hilfe“ ruft Main und den Renderer', () => {
    const a = actions();
    const tpl = template(100, 'win32', a);
    const ids = ['manual', 'tutorial', 'shortcuts', 'openLogs', 'diagnostics', 'licenses', 'about'];
    for (const id of ids) find(tpl, `help.${id}`)?.click?.();
    for (const id of ['nextArea', 'previousArea']) find(tpl, `view.${id}`)?.click?.();
    for (const run of [
      a.openManual,
      a.openTutorial,
      a.openLogs,
      a.saveDiagnostics,
      a.showLicenses,
      a.showAbout,
    ]) {
      expect(run).toHaveBeenCalledTimes(1);
    }
    expect(vi.mocked(a.editorCommand).mock.calls.map(([c]) => c)).toEqual([
      ...DeliveryMenuCommands,
    ]);
    find(tpl, 'help.tour')?.click?.();
    expect(a.editorCommand).toHaveBeenLastCalledWith('showTour');
    expect(find(tpl, 'help')?.label).toBe('Hilfe');
  });

  it('Zoom der Oberfläche in Stufen, an den Enden gesperrt', () => {
    const a = actions();
    for (const id of ['uiZoomIn', 'uiZoomOut', 'uiZoomReset']) {
      find(template(100, 'win32', a), `view.${id}`)?.click?.();
    }
    expect(vi.mocked(a.setUiZoom).mock.calls).toEqual([[110], [90], [100]]);
    expect(find(template(200, 'win32'), 'view.uiZoomIn')?.enabled).toBe(false);
    expect(find(template(80, 'win32'), 'view.uiZoomOut')?.enabled).toBe(false);
    expect(find(template(100, 'win32'), 'view.uiZoomReset')?.enabled).toBe(false);
  });
});

describe('buildMenuTemplate: Zeichnen ohne Handarbeit (M13)', () => {
  const base = {
    t: createMainI18n('de').t,
    language: 'de' as const,
    hasProject: true,
    isDev: false,
    platform: 'win32' as const,
  };
  const state = {
    canUndo: false,
    canRedo: false,
    undoLabelKey: null,
    redoLabelKey: null,
    hasSelection: true,
    gridVisible: true,
    snapEnabled: true,
  };
  const commands = [
    ['view.previousPage', 'previousPage', 'canGoToPreviousPage'],
    ['view.nextPage', 'nextPage', 'canGoToNextPage'],
    ['edit.deleteAndClose', 'deleteAndCloseWires', 'canCloseWires'],
    ['edit.resetText', 'resetText', 'canResetText'],
    ['edit.resetAllTexts', 'resetAllTexts', 'canResetAllTexts'],
  ] as const;

  it('ausgegraut ohne gemeldeten Zustand, sonst je Flag aktiv; alle Befehle des Contracts', () => {
    const act = actions();
    const off = buildMenuTemplate({ ...base, actions: act, editorState: state });
    for (const [id, command, flag] of commands) {
      expect(find(off, id)?.enabled, id).toBe(false);
      const on = buildMenuTemplate({
        ...base,
        actions: act,
        editorState: { ...state, [flag]: true },
      });
      expect(find(on, id)?.enabled, id).toBe(true);
      find(on, id)?.click?.();
      expect(act.editorCommand).toHaveBeenLastCalledWith(command);
    }
    expect(commands.map(([, command]) => command)).toEqual([...DrawingAidsMenuCommands]);
  });

  it('Seiten blättern: Kürzel nur angezeigt', () => {
    const tpl = buildMenuTemplate({ ...base, actions: actions() });
    expect(find(tpl, 'view.previousPage')).toMatchObject({
      label: 'Vorherige Seite',
      accelerator: 'PageUp',
      registerAccelerator: false,
    });
    expect(find(tpl, 'view.nextPage')).toMatchObject({
      label: 'Nächste Seite',
      accelerator: 'PageDown',
      registerAccelerator: false,
    });
  });

  it('Automatisch verbinden: Haken folgt der Einstellung, Klick schaltet um', () => {
    for (const autoConnect of [undefined, true, false]) {
      const act = actions();
      const tpl = buildMenuTemplate({
        ...base,
        actions: act,
        ...(autoConnect === undefined ? {} : { autoConnect }),
      });
      const checked = autoConnect ?? AutoConnectDefault;
      expect(find(tpl, 'view.autoConnect')).toMatchObject({ type: 'checkbox', checked });
      find(tpl, 'view.autoConnect')?.click?.();
      expect(act.setAutoConnect).toHaveBeenCalledWith(!checked);
    }
  });
});

describe('M15: Ausgabe, Bilder, Reiter', () => {
  const build = (hasProject: boolean, a = actions()) =>
    buildMenuTemplate({
      t: createMainI18n('de').t,
      language: 'de',
      hasProject,
      actions: a,
      isDev: false,
    });
  const projectItems = [
    ['file.print', 'print'],
    ['insert.image', 'insertImage'],
    ['view.nextTab', 'nextTab'],
    ['view.previousTab', 'previousTab'],
    ['view.closeTab', 'closeTab'],
  ] as const;

  it('mit Projekt bedienbar und melden ihren Befehl; ohne Projekt gesperrt', () => {
    const a = actions();
    const open = build(true, a);
    const closed = build(false);
    for (const [id, command] of projectItems) {
      expect(find(open, id)?.enabled, id).toBe(true);
      expect(find(closed, id)?.enabled, id).toBe(false);
      find(open, id)?.click?.();
      expect(a.editorCommand).toHaveBeenLastCalledWith(command);
    }
  });

  it('Symbolbibliotheken gehen auch ohne Projekt', () => {
    expect(find(build(false), 'tools.symbolLibraries')?.enabled).not.toBe(false);
  });

  it('Reiter-Kürzel kommen aus der Tabelle', () => {
    const tpl = build(true);
    expect(find(tpl, 'view.nextTab')?.accelerator).toBe('CmdOrCtrl+Tab');
    expect(find(tpl, 'view.previousTab')?.accelerator).toBe('CmdOrCtrl+Shift+Tab');
    expect(find(tpl, 'view.closeTab')?.accelerator).toBe('CmdOrCtrl+F4');
    expect(find(tpl, 'file.print')?.accelerator).toBe('CmdOrCtrl+P');
  });
});

describe('M15: Ziel mit Vorrang und Zustand ohne Seite', () => {
  const state = (patch: Partial<EditorMenuState>): EditorMenuState => ({
    canUndo: false,
    canRedo: false,
    undoLabelKey: null,
    redoLabelKey: null,
    hasSelection: false,
    gridVisible: true,
    snapEnabled: true,
    ...patch,
  });
  const build = (patch: Partial<EditorMenuState>, a = actions(), hasProject = true) =>
    buildMenuTemplate({
      t: createMainI18n('de').t,
      language: 'de',
      hasProject,
      editorState: state(patch),
      actions: a,
      isDev: false,
    });

  it('mit Ziel geht „Speichern“ an das Ziel und auf keinen Speicherweg des Projekts', () => {
    const a = actions();
    const tpl = build({ menuTarget: true }, a);
    find(tpl, 'file.save')?.click?.();
    expect(a.editorCommand).toHaveBeenCalledExactlyOnceWith('save');
    expect(a.save).not.toHaveBeenCalled();
    expect(a.saveAs).not.toHaveBeenCalled();
    expect(find(tpl, 'file.saveAs')?.enabled).toBe(false);
    expect(find(build({ menuTarget: true }, a, false), 'file.save')?.enabled).toBe(true);
  });

  it('ohne Ziel speichert Main wie bisher', () => {
    const a = actions();
    const tpl = build({ menuTarget: false }, a);
    find(tpl, 'file.save')?.click?.();
    find(tpl, 'file.saveAs')?.click?.();
    expect(a.save).toHaveBeenCalledTimes(1);
    expect(a.saveAs).toHaveBeenCalledTimes(1);
    expect(a.editorCommand).not.toHaveBeenCalled();
    expect(find(tpl, 'file.saveAs')?.enabled).toBe(true);
    expect(find(build({}, a, false), 'file.save')?.enabled).toBe(false);
  });

  it('ohne Seite sind Drucken und Bild einfügen ausgegraut', () => {
    for (const [hasPage, enabled] of [
      [false, false],
      [true, true],
    ] as const) {
      const tpl = build({ hasPage });
      expect(find(tpl, 'file.print')?.enabled).toBe(enabled);
      expect(find(tpl, 'insert.image')?.enabled).toBe(enabled);
    }
  });
});
