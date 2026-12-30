/**
 * Verteiler für Menübefehle (M15, ADR 0098): Solange ein Ziel angemeldet ist (z. B. die Makro-Werkstatt), gehen die
 * Befehle an das oberste Ziel und nie an das Projekt. Ohne Ziel bleibt alles beim Projekt.
 *
 * ```ts
 * useEffect(
 *   () =>
 *     pushMenuTarget({
 *       handle: (command) => {
 *         if (command === 'save') void saveMacro();
 *         else if (command === 'undo') controller.undo();
 *         // alles Unbekannte bleibt ohne Wirkung
 *       },
 *       // Menüpunkte folgen dem Ziel; gesperrte Punkte nähmen sonst ihrem Kürzel die Wirkung.
 *       menuState: () => ({ canUndo: editor.canUndo(), canRedo: editor.canRedo() }),
 *       subscribe: (listener) => controller.subscribeStatus(listener),
 *     }),
 *   [controller],
 * );
 * ```
 *
 * Eingabefelder behalten Rückgängig, Zwischenablage, `Entf` und „Alles auswählen“ für sich. „Datei › Speichern“ kommt
 * als `save` beim Ziel an, „Speichern unter“ ist ausgegraut. `Strg+S` und `Strg+Umschalt+S` fängt der Verteiler schon
 * im Fenster ab, auch bevor das Menü vom Ziel weiß.
 */
import type {
  EcadDocumentApi,
  EditorMenuCommand,
  EditorMenuState,
  Unsubscribe,
} from '@ecad/core/contracts';

/** `save` kommt von `Strg+S` und von „Datei › Speichern“. */
export type MenuTargetCommand = EditorMenuCommand;

export interface MenuTarget {
  /** Zeigt das Ziel selbst eine Rückfrage, lässt es die Befehle liegen. */
  readonly handle: (command: MenuTargetCommand) => void;
  /** Überschreibt Teile des Menüzustands, solange das Ziel oben liegt. */
  readonly menuState?: () => Partial<EditorMenuState>;
  /** Meldet Änderungen an `menuState`. */
  readonly subscribe?: (listener: () => void) => Unsubscribe;
}

/** Ohne eigene Angabe des Ziels: alles bedienbar, nichts vom Projekt. */
export const TargetMenuDefaults: Partial<EditorMenuState> = {
  canUndo: true,
  canRedo: true,
  undoLabelKey: null,
  redoLabelKey: null,
  hasSelection: true,
  canPaste: true,
  canTransform: true,
  hasDeviceSelection: false,
  hasWireSelection: false,
  canFollowCrossReference: false,
  canNavigateBack: false,
  canNavigateForward: false,
  canGoToPreviousPage: false,
  canGoToNextPage: false,
  canCloseWires: false,
  canResetText: false,
  canResetAllTexts: false,
  canSuggestArticle: false,
  canSwapArticle: false,
};

const targets: MenuTarget[] = [];
const listeners = new Set<() => void>();

export function menuTarget(): MenuTarget | null {
  return targets.at(-1) ?? null;
}

/** Meldet An- und Abmelden von Zielen. */
export function subscribeMenuTargets(listener: () => void): Unsubscribe {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** `Strg+S` erreicht weder das Menü noch das Projekt; `Strg+Umschalt+S` ebenso. */
function onKeyDown(event: KeyboardEvent): void {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 's') return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.shiftKey && !event.repeat) menuTarget()?.handle('save');
}

export function pushMenuTarget(target: MenuTarget): Unsubscribe {
  if (targets.length === 0) window.addEventListener('keydown', onKeyDown, true);
  targets.push(target);
  for (const listener of [...listeners]) listener();
  return () => {
    const index = targets.lastIndexOf(target);
    if (index < 0) return;
    targets.splice(index, 1);
    if (targets.length === 0) window.removeEventListener('keydown', onKeyDown, true);
    for (const listener of [...listeners]) listener();
  };
}

/** Für Teile, die Menübefehle selbst abonnieren: Mit einem Ziel erfahren sie nichts. */
export function guardMenuCommands<T extends { readonly document: EcadDocumentApi }>(api: T): T {
  const document: EcadDocumentApi = {
    ...api.document,
    onMenuCommand: (listener) =>
      api.document.onMenuCommand((event) => {
        if (menuTarget() === null) listener(event);
      }),
  };
  return { ...api, document };
}
