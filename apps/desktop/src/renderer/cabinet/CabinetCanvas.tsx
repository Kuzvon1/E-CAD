import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hitTestCabinetSurface } from '@ecad/core';
import { buildCabinetSurfaceScene, createPageRenderer } from '@ecad/render';
import type {
  Box,
  CabinetIssue,
  CabinetLayoutModel,
  CabinetPartRef,
  DocumentState,
  EntityId,
  Point,
} from '@ecad/core/contracts';
import { deviceLabel, partKey, partName, partRect, type Preview } from './cabinetLogic';

/** Maßstabsnenner der Zeichnung: Schrift und Strichstärken wie im Aufbauplan 1:5. */
const SceneScale = 5;
const FitMarginPx = 12;
const MinPxPerUnit = 0.002;
const MaxPxPerUnit = 0.5;

export interface CabinetCanvasHandle {
  /** Flächenkoordinaten unter dem Zeiger; `null` = außerhalb der Zeichenfläche. */
  readonly toSurface: (clientX: number, clientY: number) => Point | null;
  /** Fang- und Trefferweite: `px` Bildschirmpixel in 1/100 mm. */
  readonly units: (px: number) => number;
  readonly fit: () => void;
  readonly zoom: (factor: number) => void;
}

export interface CabinetCanvasProps {
  readonly state: DocumentState;
  readonly layout: CabinetLayoutModel;
  readonly surfaceId: EntityId;
  readonly selection: readonly CabinetPartRef[];
  /** Befunde dieser Fläche (ohne Vorschau). */
  readonly issues: readonly CabinetIssue[];
  readonly preview: Preview | null;
  /** Rechteck beim Aufziehen bzw. Auswahlrahmen. */
  readonly draft: Box | null;
  readonly drawing: boolean;
  /** `true` = der Aufrufer übernimmt das Ziehen; sonst verschiebt die Zeichenfläche die Ansicht. */
  readonly onDown: (event: PointerEvent, point: Point, hits: readonly CabinetPartRef[]) => boolean;
}

interface View {
  /** Bildschirmpixel je 1/100 mm. */
  readonly scale: number;
  /** Flächenpunkt in der Mitte der Ansicht. */
  readonly center: Point;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

function severityClass(issue: CabinetIssue): string {
  return issue.severity === 'error' ? 'error' : 'warning';
}

/** Zeichenfläche des Schrankfensters: eine Montagefläche, darüber Auswahl, Befunde und Ziehvorschau. */
export const CabinetCanvas = forwardRef<CabinetCanvasHandle, CabinetCanvasProps>(
  function CabinetCanvas(props, ref) {
    const { state, layout, surfaceId } = props;
    const { i18n } = useTranslation();
    const language = i18n.language.startsWith('de') ? ('de' as const) : ('en' as const);
    const host = useRef<HTMLDivElement>(null);
    const sceneRef = useRef<HTMLCanvasElement>(null);
    const overlayRef = useRef<HTMLCanvasElement>(null);
    const renderer = useRef<ReturnType<typeof createPageRenderer> | null>(null);
    const [size, setSize] = useState<Size | null>(null);
    /** `null` = Ansicht folgt dem Inhalt (ganze Fläche), bis gezoomt oder verschoben wird. */
    const [manual, setManual] = useState<(View & { readonly key: string }) | null>(null);

    const scene = useMemo(
      () =>
        state.cabinetSurfaces.has(surfaceId)
          ? buildCabinetSurfaceScene(state, { surfaceId, scale: SceneScale, language, layout })
          : null,
      [state, surfaceId, language, layout],
    );

    const fitted = useMemo((): View | null => {
      if (scene === null || size === null) return null;
      const min = scene.toSurface({ x: scene.view.bounds.minX, y: scene.view.bounds.minY });
      const max = scene.toSurface({ x: scene.view.bounds.maxX, y: scene.view.bounds.maxY });
      return {
        scale: Math.min(
          Math.max(1, size.width - 2 * FitMarginPx) / Math.max(1, max.x - min.x),
          Math.max(1, size.height - 2 * FitMarginPx) / Math.max(1, max.y - min.y),
        ),
        center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 },
      };
    }, [scene, size]);

    // Neue Fläche oder neue Maße der Fläche: wieder die ganze Fläche zeigen.
    const surface = state.cabinetSurfaces.get(surfaceId);
    const viewKey = `${surfaceId}|${String(surface?.width)}|${String(surface?.height)}`;
    const view: View | null = manual?.key === viewKey ? manual : fitted;
    const setView = (next: View): void => {
      setManual({ ...next, key: viewKey });
    };

    useEffect(() => {
      const element = host.current;
      const sceneCanvas = sceneRef.current;
      const overlayCanvas = overlayRef.current;
      if (element === null || sceneCanvas === null || overlayCanvas === null) return;
      renderer.current = createPageRenderer(sceneCanvas, overlayCanvas);
      const resize = (): void => {
        setSize({ width: element.clientWidth, height: element.clientHeight });
      };
      resize();
      const observer = new ResizeObserver(resize);
      observer.observe(element);
      return () => {
        observer.disconnect();
        renderer.current?.dispose();
        renderer.current = null;
      };
    }, []);

    useEffect(() => {
      const r = renderer.current;
      if (r === null || scene === null || size === null || view === null) return;
      r.setViewport({
        width: Math.max(1, size.width),
        height: Math.max(1, size.height),
        devicePixelRatio: window.devicePixelRatio,
      });
      r.setLayers([...state.layers.values()]);
      r.setDisplayList(scene.list);
      r.setCamera({ center: scene.toSheet(view.center), scale: view.scale * SceneScale });
    }, [scene, size, view, state]);

    const latest = useRef({ view });
    useEffect(() => {
      latest.current = { view };
    });

    const modelAt = (clientX: number, clientY: number): Point | null => {
      const element = host.current;
      const current = latest.current;
      if (element === null || current.view === null) return null;
      const rect = element.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
      return {
        x: Math.round(current.view.center.x + (x - rect.width / 2) / current.view.scale),
        y: Math.round(current.view.center.y + (y - rect.height / 2) / current.view.scale),
      };
    };

    const zoomAt = (factor: number, clientX?: number, clientY?: number): void => {
      const element = host.current;
      if (element === null) return;
      const rect = element.getBoundingClientRect();
      const dx = clientX === undefined ? 0 : clientX - rect.left - rect.width / 2;
      const dy = clientY === undefined ? 0 : clientY - rect.top - rect.height / 2;
      const v = latest.current.view;
      if (v === null) return;
      const scale = Math.min(MaxPxPerUnit, Math.max(MinPxPerUnit, v.scale * factor));
      const next = {
        scale,
        center: {
          x: v.center.x + dx / v.scale - dx / scale,
          y: v.center.y + dy / v.scale - dy / scale,
        },
      };
      latest.current = { view: next };
      setView(next);
    };
    const zoomRef = useRef(zoomAt);
    useEffect(() => {
      zoomRef.current = zoomAt;
    });

    useEffect(() => {
      const element = host.current;
      if (element === null) return;
      const onWheel = (event: WheelEvent): void => {
        event.preventDefault();
        zoomRef.current(event.deltaY < 0 ? 1.2 : 1 / 1.2, event.clientX, event.clientY);
      };
      element.addEventListener('wheel', onWheel, { passive: false });
      return () => {
        element.removeEventListener('wheel', onWheel);
      };
    }, []);

    useImperativeHandle(ref, () => ({
      toSurface: modelAt,
      units: (px) => px / (latest.current.view?.scale ?? 0.05),
      fit: () => {
        setManual(null);
      },
      zoom: (factor) => {
        zoomAt(factor);
      },
    }));

    const pan = (startX: number, startY: number): void => {
      const start = latest.current.view;
      if (start === null) return;
      const move = (event: PointerEvent): void => {
        setView({
          scale: start.scale,
          center: {
            x: start.center.x - (event.clientX - startX) / start.scale,
            y: start.center.y - (event.clientY - startY) / start.scale,
          },
        });
      };
      const up = (): void => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    };

    const screen = (box: Box): { x: number; y: number; width: number; height: number } => {
      const v = view ?? { scale: 1, center: { x: 0, y: 0 } };
      const s = size ?? { width: 0, height: 0 };
      return {
        x: (box.minX - v.center.x) * v.scale + s.width / 2,
        y: (box.minY - v.center.y) * v.scale + s.height / 2,
        width: Math.max(1, (box.maxX - box.minX) * v.scale),
        height: Math.max(1, (box.maxY - box.minY) * v.scale),
      };
    };

    const ready = view !== null && size !== null && scene !== null;
    const markers = (issues: readonly CabinetIssue[], preview: boolean) =>
      issues
        .filter((issue) => issue.severity !== 'info')
        .flatMap((issue, i) => {
          const boxes =
            issue.area !== null
              ? [issue.area]
              : issue.parts.flatMap((p) => partRect(state, layout, p) ?? []);
          return boxes.map((box, j) => (
            <rect
              key={`${preview ? 'p' : 'i'}${String(i)}-${String(j)}`}
              className={`cabinet-marker ${severityClass(issue)}`}
              data-testid={preview ? 'cabinet-preview-marker' : 'cabinet-marker'}
              data-code={issue.code}
              {...screen(box)}
            />
          ));
        });
    const previewClass = props.preview?.issues.some((i) => i.severity === 'error')
      ? 'error'
      : props.preview?.issues.some((i) => i.severity === 'warning')
        ? 'warning'
        : 'ok';

    return (
      <div
        ref={host}
        className={props.drawing ? 'cabinet-canvas drawing' : 'cabinet-canvas'}
        data-testid="cabinet-canvas"
        data-render-ready={ready}
        onPointerDown={(event) => {
          if (event.button === 1) {
            event.preventDefault();
            pan(event.clientX, event.clientY);
            return;
          }
          if (event.button !== 0) return;
          event.preventDefault();
          // Fokus aus Eingabefeldern nehmen (übernimmt deren Wert, Pfeiltasten gelten der Auswahl).
          (document.activeElement as HTMLElement | null)?.blur();
          const point = modelAt(event.clientX, event.clientY);
          if (point === null) return;
          const tolerance = Math.round(3 / (view?.scale ?? 0.05));
          const hits = hitTestCabinetSurface(state, layout, surfaceId, point, tolerance);
          if (!props.onDown(event.nativeEvent, point, hits)) pan(event.clientX, event.clientY);
        }}
      >
        <canvas ref={sceneRef} />
        <canvas ref={overlayRef} />
        {ready ? (
          <svg className="cabinet-overlay" width={size.width} height={size.height}>
            {layout.items
              .filter((item) => item.surfaceId === surfaceId)
              .map((item) => (
                <rect
                  key={item.placementId}
                  className="cabinet-hit"
                  data-testid="cabinet-item"
                  data-label={deviceLabel(state, item.deviceId)}
                  {...screen(item.box)}
                />
              ))}
            {[...state.getCabinetRailIds(surfaceId), ...state.getCabinetDuctIds(surfaceId)].map(
              (id) => {
                const part: CabinetPartRef = state.cabinetRails.has(id)
                  ? { type: 'rail', id }
                  : { type: 'duct', id };
                const box = partRect(state, layout, part);
                return box === null ? null : (
                  <rect
                    key={id}
                    className="cabinet-hit"
                    data-testid={`cabinet-${part.type}`}
                    data-label={partName(state, part)}
                    {...screen(box)}
                  />
                );
              },
            )}
            {markers(props.issues, false)}
            {props.selection.map((part) => {
              const box = partRect(state, layout, part);
              return box === null ? null : (
                <rect
                  key={partKey(part)}
                  className="cabinet-selected"
                  data-testid="cabinet-selected"
                  {...screen(box)}
                />
              );
            })}
            {props.preview?.boxes.map((box, i) => (
              <rect
                key={`ghost-${String(i)}`}
                className={`cabinet-ghost ${previewClass}`}
                data-testid="cabinet-ghost"
                {...screen(box)}
              />
            ))}
            {props.preview === null ? null : markers(props.preview.issues, true)}
            {props.draft === null ? null : (
              <rect className="cabinet-draft" {...screen(props.draft)} />
            )}
          </svg>
        ) : null}
      </div>
    );
  },
);
