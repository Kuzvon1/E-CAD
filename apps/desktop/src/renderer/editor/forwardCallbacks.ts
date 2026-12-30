import type { EditorCallbacks } from './EditorController';

/** Behandelt die Zeichenfläche selbst; der Controller ruft sie nie. */
type SurfaceOnly = 'onSymbolDropped' | 'onFunctionDropped';

/**
 * Rückrufe des Controllers an die jeweils aktuellen der Oberfläche. `Required` ist Absicht: Ein neuer Rückruf, der hier
 * fehlt, ist ein Typfehler (`onPasted` ging sonst unbemerkt verloren).
 */
export function forwardCallbacks(
  current: () => EditorCallbacks,
): Required<Omit<EditorCallbacks, SurfaceOnly>> {
  return {
    promptText: () => current().promptText(),
    onError: (error) => {
      current().onError(error);
    },
    choosePasteMode: (mode) => current().choosePasteMode?.(mode) ?? Promise.resolve(mode),
    onSymbolPlaced: (event) => {
      current().onSymbolPlaced?.(event);
    },
    onPasted: (before, payload) => {
      current().onPasted?.(before, payload);
    },
    onContextMenu: (position) => {
      current().onContextMenu?.(position);
    },
    onShowLibrary: () => {
      current().onShowLibrary?.();
    },
    onWiringNotices: (notices) => {
      current().onWiringNotices?.(notices);
    },
    onTabLimit: () => {
      current().onTabLimit?.();
    },
    onCableDefinitionPlaced: (event) => {
      current().onCableDefinitionPlaced?.(event);
    },
    onOpenCabinet: (target) => {
      current().onOpenCabinet?.(target);
    },
  };
}
