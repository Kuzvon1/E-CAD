import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLatest } from '../ui/useLatest';
import { createPageRenderer } from '@ecad/render';
import type { RenderStats } from '@ecad/core/contracts';
import type { ClipboardStore } from '../clipboard/ClipboardStore';
import type { DocumentAdapter } from '../document/DocumentAdapter';
import { CabinetViewControl } from '../panels/CabinetViewControl';
import { getDraggedFunction, getDraggedSymbol } from '../symbols/dragState';
import { EditorController, type EditorCallbacks, type EditorContext } from './EditorController';

export interface EditorSurfaceProps {
  readonly adapter: DocumentAdapter;
  readonly getContext: () => EditorContext;
  readonly callbacks: EditorCallbacks;
  readonly clipboard?: ClipboardStore;
  readonly onController: (controller: EditorController | null) => void;
  readonly onLog: (message: string, context?: Record<string, unknown>) => void;
}

/** Elemente, in denen Tastatureingaben Text sind und nicht Zeichenbefehle. */
function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  );
}

const isMac = (): boolean => navigator.platform.startsWith('Mac');

/** `Strg` (unter macOS `Cmd`, weil `Ctrl`+Klick dort das Kontextmenü öffnet) und `Alt`. */
function modifiersOf(event: MouseEvent | KeyboardEvent): { ctrl: boolean; alt: boolean } {
  return { ctrl: isMac() ? event.metaKey : event.ctrlKey, alt: event.altKey };
}

/**
 * Zeichenfläche: zwei übereinanderliegende Canvas (Szene, Overlay), `PageRenderer` und
 * `EditorController`. Setzt `data-render-ready` und `data-avg-frame-ms` am Szenen-Canvas (E2E).
 */
export function EditorSurface(props: EditorSurfaceProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useLatest(props);
  const [viewControl, setViewControl] = useState<EditorController | null>(null);
  const { adapter } = props;
  const { t } = useTranslation();

  useEffect(() => {
    const host = hostRef.current;
    const scene = sceneRef.current;
    const overlay = overlayRef.current;
    if (host === null || scene === null || overlay === null) return;
    let renderer: ReturnType<typeof createPageRenderer>;
    try {
      renderer = createPageRenderer(scene, overlay);
    } catch (cause) {
      propsRef.current.onLog('canvas renderer unavailable', { cause: String(cause) });
      return;
    }
    const controller = new EditorController({
      adapter,
      renderer,
      getContext: () => propsRef.current.getContext(),
      clipboard: propsRef.current.clipboard,
      callbacks: {
        promptText: () => propsRef.current.callbacks.promptText(),
        onError: (error) => {
          propsRef.current.callbacks.onError(error);
        },
        choosePasteMode: (mode) =>
          propsRef.current.callbacks.choosePasteMode?.(mode) ?? Promise.resolve(mode),
        onSymbolPlaced: (event) => {
          propsRef.current.callbacks.onSymbolPlaced?.(event);
        },
        onContextMenu: (position) => {
          propsRef.current.callbacks.onContextMenu?.(position);
        },
        onShowLibrary: () => {
          propsRef.current.callbacks.onShowLibrary?.();
        },
        onWiringNotices: (notices) => {
          propsRef.current.callbacks.onWiringNotices?.(notices);
        },
        onCableDefinitionPlaced: (event) => {
          propsRef.current.callbacks.onCableDefinitionPlaced?.(event);
        },
        onOpenCabinet: (target) => {
          propsRef.current.callbacks.onOpenCabinet?.(target);
        },
      },
    });
    const cleanups: (() => void)[] = [];

    // --- Größe ---
    const resize = (): void => {
      const rect = host.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      controller.setViewport(rect.width, rect.height, window.devicePixelRatio);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    cleanups.push(() => {
      observer.disconnect();
    });
    resize();

    // --- Zeigereingaben (nativ, damit `wheel` nicht passiv ist) ---
    const local = (event: MouseEvent): { x: number; y: number } => {
      const rect = overlay.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      handler: (event: HTMLElementEventMap[K]) => void,
      options?: AddEventListenerOptions,
    ): void => {
      overlay.addEventListener(type, handler as EventListener, options);
      cleanups.push(() => {
        overlay.removeEventListener(type, handler as EventListener, options);
      });
    };
    on('pointerdown', (event) => {
      try {
        overlay.setPointerCapture(event.pointerId);
      } catch {
        // synthetische Ereignisse (E2E-Messung) haben keinen aktiven Zeiger
      }
      controller.pointerDown({
        ...local(event),
        ...modifiersOf(event),
        button: event.button,
        shift: event.shiftKey,
      });
      if (event.button === 1) event.preventDefault();
    });
    on('pointermove', (event) => {
      controller.pointerMove({ ...local(event), ...modifiersOf(event) });
    });
    on('pointerup', (event) => {
      try {
        overlay.releasePointerCapture(event.pointerId);
      } catch {
        // wie oben
      }
      controller.pointerUp({ ...local(event), ...modifiersOf(event), button: event.button });
    });
    on('pointercancel', () => {
      controller.cancel();
    });
    on('pointerleave', () => {
      controller.pointerLeave();
    });
    on('dblclick', (event) => {
      controller.doubleClick(local(event));
    });
    on(
      'wheel',
      (event) => {
        event.preventDefault();
        controller.wheel({ ...local(event), deltaY: event.deltaY });
      },
      { passive: false },
    );
    on('contextmenu', (event) => {
      event.preventDefault();
      controller.contextMenuAt(local(event), { x: event.clientX, y: event.clientY });
    });
    // Symbol aus dem Bibliotheksbrowser auf die Zeichenfläche ziehen: einmal platzieren.
    on('dragover', (event) => {
      if (getDraggedSymbol() === null && getDraggedFunction() === null) return;
      event.preventDefault();
      if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'copy';
    });
    on('drop', (event) => {
      const source = getDraggedSymbol();
      const fn = getDraggedFunction();
      if (source === null && fn === null) return;
      event.preventDefault();
      // M13: Die beim Ablegen gehaltenen Tasten gelten auch nach einer Rückfrage.
      const at = { ...local(event), ...modifiersOf(event) };
      // M14: freie Funktion aus der Geräteliste
      if (fn !== null) propsRef.current.callbacks.onFunctionDropped?.(fn, at);
      if (source === null) return;
      // M7: SPS-Symbole brauchen erst Baugruppe und Kanal
      if (propsRef.current.callbacks.onSymbolDropped?.(source, at) === true) return;
      controller.placeOnce({ source, device: 'auto' }, at);
    });
    on('auxclick', (event) => {
      event.preventDefault();
    });

    // --- Tastatur ---
    const modalOpen = (): boolean => document.querySelector('[role="dialog"]') !== null;
    const onKeyDown = (event: KeyboardEvent): void => {
      // M13: Die Vorschau folgt `Strg` sofort, gleich wo der Fokus steht.
      controller.setModifiers(modifiersOf(event));
      // M13: `Alt` beim Textziehen öffnet unter Windows nicht die Menüleiste.
      if (event.key === 'Alt' && controller.claimsAlt()) event.preventDefault();
      // Listen, Reiter und Menüs haben die Taste schon verbraucht.
      if (event.defaultPrevented || isEditable(event.target) || modalOpen()) return;
      const { ctrl } = modifiersOf(event);
      // `Strg+Eingabe` setzt das Anhängsel ohne Leitungen ab.
      const plainEnter = ctrl && event.key === 'Enter' && controller.ghostActive;
      if (!plainEnter && (event.ctrlKey || event.metaKey || event.altKey)) return;
      if (event.target instanceof HTMLButtonElement && event.key === ' ') {
        // Leertaste ist Pan-Modifikator, nicht „Button auslösen“.
        event.preventDefault();
      }
      const consumed = controller.keyDown({
        key: event.key,
        shift: event.shiftKey,
        ctrl,
        repeat: event.repeat,
      });
      if (consumed) event.preventDefault();
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      controller.setModifiers(modifiersOf(event));
      if (event.key === 'Alt' && controller.claimsAlt()) {
        event.preventDefault();
        controller.releaseAlt();
      }
      controller.keyUp({ key: event.key });
    };
    // Loslassen außerhalb des Fensters meldet sich nicht.
    const onBlur = (): void => {
      controller.setModifiers({ ctrl: false, alt: false });
      controller.releaseAlt();
    };
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    cleanups.push(() => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    });

    // --- Schrift: nach dem Laden neu zeichnen ---
    if ('fonts' in document) {
      void document.fonts
        .load("16px 'ECAD Standard'")
        .then(() => {
          renderer.requestRender();
        })
        .catch((cause: unknown) => {
          propsRef.current.onLog('font load failed', { cause: String(cause) });
        });
    }

    // --- Messwerte für E2E ---
    scene.dataset['renderReady'] = 'false';
    scene.dataset['avgFrameMs'] = '0';
    let frameHandle = 0;
    const markReady = (): void => {
      cancelAnimationFrame(frameHandle);
      if (!controller.ready) {
        scene.dataset['renderReady'] = 'false';
        return;
      }
      // Erst nach dem ersten tatsächlich gezeichneten Frame.
      frameHandle = requestAnimationFrame(() => {
        frameHandle = requestAnimationFrame(() => {
          scene.dataset['renderReady'] = controller.ready ? 'true' : 'false';
        });
      });
    };
    cleanups.push(controller.onReadyChange(markReady));
    const statsTimer = window.setInterval(() => {
      scene.dataset['avgFrameMs'] = renderer.getStats().averageFrameMs.toFixed(2);
    }, 1000);
    // Messhook der perf-E2E: Zeichenzeit je Frame (`RenderStats.lastFrameMs`) ohne DOM-Umweg.
    const hook = globalThis as { __ECAD_RENDER_STATS__?: () => RenderStats };
    hook.__ECAD_RENDER_STATS__ = () => renderer.getStats();
    // M13 E2E: Plan der angezeigten Vorschau, zum Vergleich mit dem, was der Klick erzeugt.
    const wiringHook = globalThis as { __ECAD_WIRING_PREVIEW__?: () => unknown };
    wiringHook.__ECAD_WIRING_PREVIEW__ = () => controller.wiringPlan();
    cleanups.push(() => {
      window.clearInterval(statsTimer);
      cancelAnimationFrame(frameHandle);
      delete hook.__ECAD_RENDER_STATS__;
      delete wiringHook.__ECAD_WIRING_PREVIEW__;
    });

    // --- Flush: offene Werkzeug-Transaktionen verwerfen ---
    adapter.setBeforeFlush(() => {
      controller.cancel();
    });
    cleanups.push(() => {
      adapter.setBeforeFlush(null);
    });

    controller.attach();
    const { onController } = propsRef.current;
    onController(controller);
    setViewControl(controller);
    return () => {
      setViewControl(null);
      onController(null);
      controller.detach();
      for (const cleanup of cleanups.reverse()) cleanup();
      renderer.dispose();
    };
  }, [adapter, propsRef]);

  return (
    <div
      className="surface"
      ref={hostRef}
      data-testid="surface"
      data-area="canvas"
      role="application"
      aria-label={t('areas.canvas')}
      tabIndex={0}
    >
      <canvas ref={sceneRef} className="scene-canvas" data-testid="scene-canvas" />
      <canvas ref={overlayRef} className="overlay-canvas" data-testid="overlay-canvas" />
      {viewControl === null ? null : (
        <CabinetViewControl adapter={adapter} controller={viewControl} />
      )}
    </div>
  );
}
