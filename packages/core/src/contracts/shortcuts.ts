/**
 * Tastenkürzel (ADR 0080). Einzige Quelle für natives Menü, Zeichenfläche, Übersicht „Tastenkürzel“ und Handbuch.
 * Fest vorgegeben, nicht vom Anwender änderbar. Tests halten Menü, Handbuch und diese Tabelle gleich.
 */
export const ShortcutScopes = ['menu', 'canvas'] as const;
export type ShortcutScope = (typeof ShortcutScopes)[number];

/** Gruppen der Übersicht; Texte `shortcuts.groups.<gruppe>`. */
export const ShortcutGroups = ['file', 'edit', 'insert', 'view', 'tools', 'help'] as const;
export type ShortcutGroup = (typeof ShortcutGroups)[number];

export interface Shortcut {
  /**
   * `menu`: ID des Menüeintrags, dort ist auch der Text. `canvas`: Text unter `shortcuts.canvas.<id>`.
   */
  readonly id: string;
  readonly scope: ShortcutScope;
  readonly group: ShortcutGroup;
  /** Schreibweise wie Electron-Accelerator (`CmdOrCtrl+Shift+F`). Mehrere = gleichwertig. */
  readonly keys: readonly string[];
}

const menu = (group: ShortcutGroup, id: string, ...keys: readonly string[]): Shortcut => ({
  id,
  scope: 'menu',
  group,
  keys,
});
const canvas = (group: ShortcutGroup, id: string, ...keys: readonly string[]): Shortcut => ({
  id,
  scope: 'canvas',
  group,
  keys,
});

export const Shortcuts: readonly Shortcut[] = [
  menu('file', 'file.new', 'CmdOrCtrl+N'),
  menu('file', 'file.open', 'CmdOrCtrl+O'),
  menu('file', 'file.save', 'CmdOrCtrl+S'),
  menu('file', 'file.saveAs', 'CmdOrCtrl+Shift+S'),
  menu('file', 'file.close', 'CmdOrCtrl+W'),
  /** Neu in M15 (ADR 0092). */
  menu('file', 'file.print', 'CmdOrCtrl+P'),
  menu('edit', 'edit.undo', 'CmdOrCtrl+Z'),
  menu('edit', 'edit.redo', 'CmdOrCtrl+Y'),
  menu('edit', 'edit.redoAlt', 'CmdOrCtrl+Shift+Z'),
  menu('edit', 'edit.cut', 'CmdOrCtrl+X'),
  menu('edit', 'edit.copy', 'CmdOrCtrl+C'),
  menu('edit', 'edit.paste', 'CmdOrCtrl+V'),
  menu('edit', 'edit.duplicate', 'CmdOrCtrl+D'),
  menu('edit', 'edit.delete', 'Delete'),
  menu('edit', 'edit.selectAll', 'CmdOrCtrl+A'),
  menu('edit', 'edit.rotate', 'CmdOrCtrl+R'),
  menu('edit', 'edit.properties', 'Alt+Return'),
  menu('edit', 'edit.navigateBack', 'Alt+Left'),
  menu('edit', 'edit.navigateForward', 'Alt+Right'),
  menu('insert', 'insert.symbol', 'CmdOrCtrl+I'),
  menu('insert', 'insert.macro', 'CmdOrCtrl+M'),
  menu('insert', 'insert.wire', 'L'),
  menu('tools', 'tools.findReplace', 'CmdOrCtrl+Shift+F'),
  /** Neu in M12. */
  menu('tools', 'tools.checkProject', 'F8'),
  menu('view', 'view.zoomFit', 'CmdOrCtrl+0'),
  menu('view', 'view.zoomIn', 'CmdOrCtrl+Plus'),
  menu('view', 'view.zoomOut', 'CmdOrCtrl+-'),
  menu('view', 'view.grid', 'F7'),
  menu('view', 'view.snap', 'F9'),
  /** Neu in M12: nächster bzw. voriger Bereich (Menüleiste ausgenommen). */
  menu('view', 'view.nextArea', 'F6'),
  menu('view', 'view.previousArea', 'Shift+F6'),
  /** Neu in M13: Seiten blättern. Im Menü nur angezeigt, nicht registriert. */
  menu('view', 'view.previousPage', 'PageUp'),
  menu('view', 'view.nextPage', 'PageDown'),
  /** Neu in M15: Reiter (ADR 0099). */
  menu('view', 'view.nextTab', 'CmdOrCtrl+Tab'),
  menu('view', 'view.previousTab', 'CmdOrCtrl+Shift+Tab'),
  menu('view', 'view.closeTab', 'CmdOrCtrl+F4'),
  /** Neu in M12. */
  menu('help', 'help.manual', 'F1'),
  menu('help', 'help.shortcuts', 'CmdOrCtrl+F1'),
  canvas('edit', 'cancel', 'Escape'),
  canvas('edit', 'finishPolyline', 'Return'),
  canvas('edit', 'rotate', 'R', 'Space'),
  canvas('edit', 'mirrorHorizontal', 'M'),
  canvas('edit', 'mirrorVertical', 'Shift+M'),
  canvas('edit', 'nudge', 'Left', 'Right', 'Up', 'Down'),
  canvas('edit', 'nudgeFast', 'Shift+Left', 'Shift+Right', 'Shift+Up', 'Shift+Down'),
  canvas('insert', 'showLibrary', 'I'),
  canvas('view', 'pan', 'Space'),
  /** Neu in M12: Objekte der Seite ohne Maus erreichen. Nicht Tab, damit der Fokus die Fläche verlassen kann. */
  canvas('edit', 'selectNext', 'N'),
  canvas('edit', 'selectPrevious', 'Shift+N'),
  /** Neu in M12: Absetzen ohne Maus (Symbol, Makro, Eingefügtes, Schrankansicht hängt an der Vorschau). */
  canvas('insert', 'placeMove', 'Left', 'Right', 'Up', 'Down'),
  canvas('insert', 'placeMoveFast', 'Shift+Left', 'Shift+Right', 'Shift+Up', 'Shift+Down'),
  canvas('insert', 'placeConfirm', 'Return'),
  canvas('insert', 'placeCancel', 'Escape'),
  /** Neu in M13: den gewählten Text verschieben. */
  canvas('edit', 'moveText', 'Left', 'Right', 'Up', 'Down'),
  canvas('edit', 'moveTextFast', 'Shift+Left', 'Shift+Right', 'Shift+Up', 'Shift+Down'),
];
