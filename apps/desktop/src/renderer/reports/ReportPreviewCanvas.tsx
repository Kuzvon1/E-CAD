import { useEffect, useRef } from 'react';
import type { Layer, PageDisplayList, PageRenderer } from '@ecad/core/contracts';
import { createPageRenderer, panBy, wheelFactor, zoomAt } from '@ecad/render';
import { screenImages } from '../images/screenImages';
import { useLatest } from '../ui/useLatest';

export interface ReportPreviewCanvasProps {
  readonly page: PageDisplayList | null;
  /** Layer-Stile (Farbe des Rahmens); Berichtsinhalt hat keinen Layer. */
  readonly layers: readonly Layer[];
  /** Zähler: Änderung = Kamera auf ganze Seite setzen (Seitenwechsel, Knopf „Ganze Seite“). */
  readonly fitSignal: number;
  readonly onLog?: (message: string, context?: Record<string, unknown>) => void;
}

/**
 * Vorschau einer Berichtsseite über den Canvas-Renderer (ADR 0007) mit EIGENER Kamera: Zoom (Mausrad) und
 * Verschieben (Ziehen) laufen direkt am Renderer, ohne React-Zustand (Review M3 M6: kein Neurendern des
 * Baums je Frame). Items mit `source 'report'` werden nur über `setDisplayList` ersetzt.
 */
export function ReportPreviewCanvas({ page, layers, fitSignal, onLog }: ReportPreviewCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<PageRenderer | null>(null);
  const viewportRef = useRef({ width: 1, height: 1 });
  const fitRef = useRef(true);
  const onLogRef = useLatest(onLog);

  useEffect(() => {
    const host = hostRef.current;
    const scene = sceneRef.current;
    const overlay = overlayRef.current;
    if (host === null || scene === null || overlay === null) return;
    let renderer: ReturnType<typeof createPageRenderer>;
    try {
      renderer = createPageRenderer(scene, overlay);
    } catch (cause) {
      onLogRef.current?.('report preview renderer unavailable', { cause: String(cause) });
      return;
    }
    renderer.setImages(screenImages());
    renderer.setViewOptions({ gridVisible: false, snapEnabled: false, snapRadiusPx: 0 }, 400);
    rendererRef.current = renderer;

    const resize = (): void => {
      const rect = host.getBoundingClientRect();
      viewportRef.current = { width: rect.width, height: rect.height };
      renderer.setViewport({
        width: rect.width,
        height: rect.height,
        devicePixelRatio: window.devicePixelRatio,
      });
      if (fitRef.current) renderer.zoomToFit();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    let drag: { x: number; y: number; id: number } | null = null;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      if (event.deltaY === 0) return;
      const rect = overlay.getBoundingClientRect();
      const steps = Math.max(-3, Math.min(3, -event.deltaY / 100));
      fitRef.current = false;
      renderer.setCamera(
        zoomAt(
          renderer.getCamera(),
          viewportRef.current,
          { x: event.clientX - rect.left, y: event.clientY - rect.top },
          wheelFactor(steps),
        ),
      );
    };
    const onDown = (event: PointerEvent): void => {
      if (event.button !== 0 && event.button !== 1) return;
      drag = { x: event.clientX, y: event.clientY, id: event.pointerId };
      overlay.setPointerCapture(event.pointerId);
    };
    const onMove = (event: PointerEvent): void => {
      if (drag?.id !== event.pointerId) return;
      fitRef.current = false;
      renderer.setCamera(
        panBy(renderer.getCamera(), event.clientX - drag.x, event.clientY - drag.y),
      );
      drag = { ...drag, x: event.clientX, y: event.clientY };
    };
    const onUp = (event: PointerEvent): void => {
      if (drag?.id !== event.pointerId) return;
      drag = null;
      overlay.releasePointerCapture(event.pointerId);
    };
    overlay.addEventListener('wheel', onWheel, { passive: false });
    overlay.addEventListener('pointerdown', onDown);
    overlay.addEventListener('pointermove', onMove);
    overlay.addEventListener('pointerup', onUp);
    overlay.addEventListener('pointercancel', onUp);
    return () => {
      observer.disconnect();
      overlay.removeEventListener('wheel', onWheel);
      overlay.removeEventListener('pointerdown', onDown);
      overlay.removeEventListener('pointermove', onMove);
      overlay.removeEventListener('pointerup', onUp);
      overlay.removeEventListener('pointercancel', onUp);
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [onLogRef]);

  useEffect(() => {
    rendererRef.current?.setLayers(layers);
  }, [layers]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (renderer === null || page === null) return;
    renderer.setDisplayList(page);
    if (fitRef.current) renderer.zoomToFit();
  }, [page]);

  useEffect(() => {
    fitRef.current = true;
    rendererRef.current?.zoomToFit();
  }, [fitSignal]);

  return (
    <div className="report-preview" ref={hostRef} data-testid="report-preview">
      <canvas ref={sceneRef} className="report-preview-scene" data-testid="report-scene-canvas" />
      <canvas
        ref={overlayRef}
        className="report-preview-overlay"
        data-testid="report-overlay-canvas"
      />
    </div>
  );
}
