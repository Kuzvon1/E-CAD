/** Zeichenfläche des Schriftfeld-Editors (SVG, lokale Koordinaten in 1/100 mm, Ursprung links oben). */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { templateDraftOperations as ops } from '@ecad/core';
import { commandToSvg, type SvgImageHref } from '@ecad/render';
import type {
  Box,
  Point,
  TemplateElementRef,
  TitleBlockDefinition,
  TitleBlockFieldSource,
} from '@ecad/core/contracts';
import { svgPoint, zoomedView, type CanvasView } from '../symbolEditor/DraftCanvas.view';
import {
  DefaultLineWidth,
  DefaultTextHeight,
  dragBox,
  elementBox,
  fieldOf,
  formatMm,
  graphicOf,
  handlesOf,
  hitTest,
  refsInside,
  sameRef,
  snapInDraft,
  snapPoint,
  titleBlockItems,
  type DrawOptions,
  type HandleId,
  type TemplateTool,
} from './model';

export interface TemplateCanvasProps {
  readonly draft: TitleBlockDefinition;
  readonly tool: TemplateTool;
  readonly selection: readonly TemplateElementRef[];
  /** Quelle, die das Werkzeug „Feld“ setzt. */
  readonly fieldSource: TitleBlockFieldSource;
  /** Fangraster in 1/100 mm; 0 = aus. */
  readonly grid: number;
  readonly drawOptions: DrawOptions;
  readonly imageHref: SvgImageHref;
  /** Ein Undo-Schritt; `false` = abgelehnt. */
  readonly onApply: (
    label: string,
    update: (draft: TitleBlockDefinition) => TitleBlockDefinition,
  ) => boolean;
  readonly onSelection: (selection: readonly TemplateElementRef[]) => void;
  /** Neues Text- oder Feldelement: zurück zum Auswählen, damit die Angaben rechts bearbeitet werden. */
  readonly onPlaced: (ref: TemplateElementRef) => void;
  readonly fitSignal: number;
}

type Drag =
  | { readonly kind: 'move'; readonly start: Point; readonly delta: Point }
  | { readonly kind: 'resize'; readonly handle: HandleId; readonly to: Point }
  | { readonly kind: 'box'; readonly from: Point; readonly to: Point }
  | { readonly kind: 'pan'; readonly lastX: number; readonly lastY: number };

const MinZoom = 0.3;
const MaxZoom = 24;
const Accent = '#2b6cb0';

/** Neuer Entwurf nach dem Ziehen eines Griffs. */
export function resizeByHandle(
  draft: TitleBlockDefinition,
  ref: TemplateElementRef,
  handle: HandleId,
  to: Point,
  options: DrawOptions,
): TitleBlockDefinition {
  const g = graphicOf(draft, ref);
  if (g?.kind === 'line') {
    return ops.updateElement(draft, ref, handle === 'start' ? { start: to } : { end: to });
  }
  const box = elementBox(draft, ref, options);
  if (box === undefined) return draft;
  const next = dragBox(box, handle, to, g?.kind === 'image' ? g.width / g.height : undefined);
  const field = fieldOf(draft, ref);
  if (field === undefined) return ops.resizeElement(draft, ref, next);
  // Die Grundlinie bleibt stehen; nur Breite und waagerechter Ankerpunkt ändern sich.
  const x =
    field.hAlign === 'left'
      ? next.minX
      : field.hAlign === 'right'
        ? next.maxX
        : Math.round((next.minX + next.maxX) / 2);
  return ops.updateElement(draft, ref, {
    position: { x, y: field.position.y },
    maxWidth: Math.round(next.maxX - next.minX),
  });
}

export function TemplateCanvas(props: TemplateCanvasProps) {
  const { draft, tool, selection, grid, drawOptions } = props;
  const { t, i18n } = useTranslation();
  const svgRef = useRef<SVGSVGElement>(null);
  const baseOf = (): { width: number; height: number } => ({
    width: draft.titleBlock.width * 1.1 + 600,
    height: draft.titleBlock.height * 1.25 + 600,
  });
  const fitted = (): CanvasView => ({
    cx: draft.titleBlock.width / 2,
    cy: draft.titleBlock.height / 2,
    zoom: 1,
  });
  const [base, setBase] = useState(baseOf);
  const [view, setView] = useState<CanvasView>(fitted);
  const [fitSeen, setFitSeen] = useState(props.fitSignal);
  if (fitSeen !== props.fitSignal) {
    setFitSeen(props.fitSignal);
    setBase(baseOf());
    setView(fitted());
  }
  const [size, setSize] = useState({ width: 800, height: 500 });
  const [cursor, setCursor] = useState<Point | null>(null);
  const [start, setStart] = useState<{ tool: TemplateTool; point: Point } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const downRef = useRef<{ x: number; y: number } | null>(null);
  const pending = start?.tool === tool ? start.point : null;

  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (svg === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      setSize({ width: svg.clientWidth || 1, height: svg.clientHeight || 1 });
    });
    observer.observe(svg);
    return () => {
      observer.disconnect();
    };
  }, []);

  const width = base.width / view.zoom;
  const height = base.height / view.zoom;
  /** Einheiten je Bildschirmpunkt. */
  const px = Math.max(width / size.width, height / size.height);
  const viewBox = `${String(view.cx - width / 2)} ${String(view.cy - height / 2)} ${String(width)} ${String(height)}`;

  const setDragState = (next: Drag | null): void => {
    dragRef.current = next;
    setDrag(next);
  };

  // Esc bricht Ziehen bzw. angefangene Linie ab. Beim Einhängen angemeldet: Kinder melden sich vor dem Fenster an.
  const busy = useRef(false);
  useEffect(() => {
    busy.current = pending !== null || drag !== null;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !busy.current) return;
      busy.current = false;
      event.stopImmediatePropagation();
      event.preventDefault();
      setStart(null);
      dragRef.current = null;
      setDrag(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, []);

  const local = (event: React.PointerEvent): Point =>
    svgPoint(svgRef.current, event.clientX, event.clientY);
  const snap = (raw: Point, free: boolean): Point =>
    free ? snapPoint(raw, 0) : snapInDraft(draft, raw, grid, 8 * px);

  const selected = selection.length === 1 ? selection[0] : undefined;

  const addGraphic = (label: string, from: Point, to: Point): void => {
    const box: Box = {
      minX: Math.min(from.x, to.x),
      minY: Math.min(from.y, to.y),
      maxX: Math.max(from.x, to.x),
      maxY: Math.max(from.y, to.y),
    };
    const index = draft.titleBlock.graphics.length;
    let added: boolean;
    if (tool === 'line') {
      if (from.x === to.x && from.y === to.y) return;
      added = props.onApply(label, (d) =>
        ops.addGraphic(d, {
          kind: 'line',
          start: from,
          end: to,
          width: DefaultLineWidth,
          lineType: 'solid',
        }),
      );
    } else {
      if (box.maxX === box.minX || box.maxY === box.minY) return;
      added = props.onApply(label, (d) =>
        ops.addGraphic(d, {
          kind: 'rectangle',
          origin: { x: box.minX, y: box.minY },
          width: box.maxX - box.minX,
          height: box.maxY - box.minY,
          lineWidth: DefaultLineWidth,
          fill: null,
        }),
      );
    }
    if (added) props.onSelection([{ type: 'graphic', index }]);
  };

  const place = (point: Point): void => {
    if (tool === 'text') {
      const index = draft.titleBlock.graphics.length;
      const ok = props.onApply('text', (d) =>
        ops.addGraphic(d, {
          kind: 'text',
          position: point,
          content: t('templateEditor.newText'),
          labelKey: null,
          height: DefaultTextHeight,
          rotation: 0,
          hAlign: 'left',
          vAlign: 'baseline',
          font: 'standard',
        }),
      );
      if (ok) props.onPlaced({ type: 'graphic', index });
    } else if (tool === 'field') {
      let key = '';
      const ok = props.onApply('field', (d) => {
        const next = ops.addField(d, {
          source: props.fieldSource,
          position: point,
          height: DefaultTextHeight,
          hAlign: 'left',
          vAlign: 'baseline',
          font: 'standard',
          maxWidth: null,
        });
        key = next.titleBlock.fields.at(-1)?.key ?? '';
        return next;
      });
      if (ok) props.onPlaced({ type: 'field', key });
    }
  };

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>): void => {
    event.currentTarget.focus({ preventScroll: true });
    if (event.button === 1) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragState({ kind: 'pan', lastX: event.clientX, lastY: event.clientY });
      return;
    }
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const raw = local(event);
    downRef.current = { x: event.clientX, y: event.clientY };
    if (tool === 'select') {
      if (selected !== undefined) {
        const handle = handlesOf(draft, selected, drawOptions).find(
          (h) => Math.hypot(h.point.x - raw.x, h.point.y - raw.y) <= 8 * px,
        );
        if (handle !== undefined) {
          setDragState({ kind: 'resize', handle: handle.id, to: handle.point });
          return;
        }
      }
      const hit = hitTest(draft, raw, 5 * px, drawOptions);
      if (hit === undefined) {
        if (!event.shiftKey) props.onSelection([]);
        setDragState({ kind: 'box', from: raw, to: raw });
        return;
      }
      const already = selection.some((r) => sameRef(r, hit));
      if (event.shiftKey) {
        props.onSelection(
          already ? selection.filter((r) => !sameRef(r, hit)) : [...selection, hit],
        );
        if (already) return;
      } else if (!already) {
        props.onSelection([hit]);
      }
      setDragState({ kind: 'move', start: raw, delta: { x: 0, y: 0 } });
      return;
    }
    if ((tool === 'line' || tool === 'rectangle') && pending === null) {
      setStart({ tool, point: snap(raw, event.altKey) });
    }
  };

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>): void => {
    const current = dragRef.current;
    if (current?.kind === 'pan') {
      const dx = (event.clientX - current.lastX) * px;
      const dy = (event.clientY - current.lastY) * px;
      setDragState({ kind: 'pan', lastX: event.clientX, lastY: event.clientY });
      setView((v) => ({ ...v, cx: v.cx - dx, cy: v.cy - dy }));
      return;
    }
    const raw = local(event);
    setCursor(snap(raw, event.altKey));
    const down = downRef.current;
    const moved = down !== null && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 3;
    if (current?.kind === 'move') {
      if (!moved && current.delta.x === 0 && current.delta.y === 0) return;
      const delta = snapPoint(
        { x: raw.x - current.start.x, y: raw.y - current.start.y },
        event.altKey ? 0 : grid,
      );
      setDragState({ ...current, delta });
    } else if (current?.kind === 'resize') {
      setDragState({ ...current, to: snap(raw, event.altKey) });
    } else if (current?.kind === 'box') {
      setDragState({ ...current, to: raw });
    }
  };

  const onPointerUp = (event: React.PointerEvent<SVGSVGElement>): void => {
    const ended = dragRef.current;
    setDragState(null);
    const down = downRef.current;
    downRef.current = null;
    if (event.button !== 0 || ended?.kind === 'pan') return;
    const raw = local(event);
    if (tool === 'select') {
      if (ended?.kind === 'move' && (ended.delta.x !== 0 || ended.delta.y !== 0)) {
        props.onApply('move', (d) => ops.moveElements(d, selection, ended.delta));
      } else if (ended?.kind === 'resize' && selected !== undefined && down !== null) {
        if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 3) {
          props.onApply('resize', (d) =>
            resizeByHandle(d, selected, ended.handle, ended.to, drawOptions),
          );
        }
      } else if (ended?.kind === 'box') {
        const found = refsInside(
          draft,
          {
            minX: Math.min(ended.from.x, ended.to.x),
            minY: Math.min(ended.from.y, ended.to.y),
            maxX: Math.max(ended.from.x, ended.to.x),
            maxY: Math.max(ended.from.y, ended.to.y),
          },
          drawOptions,
        );
        if (found.length > 0) {
          props.onSelection(
            event.shiftKey
              ? [...selection, ...found.filter((r) => !selection.some((s) => sameRef(s, r)))]
              : found,
          );
        }
      }
      return;
    }
    const point = snap(raw, event.altKey);
    if (tool === 'line' || tool === 'rectangle') {
      if (pending === null || down === null) return;
      const travelled = Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6;
      const samePlace = pending.x === point.x && pending.y === point.y;
      // Erster Klick setzt den Anfang, der zweite oder das Loslassen nach dem Ziehen das Ende.
      if (!travelled && samePlace) return;
      setStart(null);
      addGraphic(tool, pending, point);
    } else {
      place(point);
    }
  };

  /** Ohne Maus: Eingabetaste setzt das Element in die Mitte der Ansicht. */
  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key !== 'Enter' || tool === 'select') return;
    event.preventDefault();
    const center = snapPoint({ x: view.cx, y: view.cy }, grid);
    if (tool === 'line') addGraphic(tool, center, { x: center.x + 2000, y: center.y });
    else if (tool === 'rectangle') {
      addGraphic(tool, center, { x: center.x + 2000, y: center.y + 1000 });
    } else place(center);
  };

  // --- Darstellung -------------------------------------------------------------------------
  const shown = useMemo(() => {
    if (drag?.kind === 'move' && (drag.delta.x !== 0 || drag.delta.y !== 0)) {
      return ops.moveElements(draft, selection, drag.delta);
    }
    if (drag?.kind === 'resize' && selected !== undefined) {
      return resizeByHandle(draft, selected, drag.handle, drag.to, drawOptions);
    }
    return draft;
  }, [draft, drag, selection, selected, drawOptions]);

  const markup = useMemo(
    () =>
      titleBlockItems(shown, drawOptions)
        .flatMap((item) => item.commands)
        .map((c) => commandToSvg(c, props.imageHref))
        .join(''),
    [shown, drawOptions, props.imageHref],
  );

  const major = grid >= 500 || grid === 0 ? 1000 : 500;
  const background = {
    x: view.cx - width * 2,
    y: view.cy - height * 2,
    width: width * 4,
    height: height * 4,
  };
  const ghost = pending !== null && cursor !== null ? { from: pending, to: cursor } : null;

  return (
    <div className="draft-canvas-wrap">
      <svg
        ref={svgRef}
        className="draft-canvas te-canvas"
        data-testid="te-canvas"
        data-tool={tool}
        data-zoom={view.zoom.toFixed(3)}
        data-pending={pending === null ? 0 : 1}
        viewBox={viewBox}
        preserveAspectRatio="xMidYMid meet"
        tabIndex={0}
        role="application"
        aria-label={t('templateEditor.canvas')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          setCursor(null);
        }}
        onKeyDown={onKeyDown}
        onWheel={(event) => {
          const at = svgPoint(svgRef.current, event.clientX, event.clientY);
          const factor = event.deltaY < 0 ? 1.2 : 1 / 1.2;
          setView((v) => zoomedView(v, at, factor, MinZoom, MaxZoom));
        }}
        onContextMenu={(event) => {
          event.preventDefault();
        }}
      >
        <defs>
          {[
            { id: 'te-grid', step: grid, radius: 0.8, color: '#c3ccd5' },
            { id: 'te-grid-major', step: major, radius: 1.3, color: '#8b97a3' },
          ].map((g) =>
            g.step <= 0 ? null : (
              <pattern
                key={g.id}
                id={g.id}
                width={g.step}
                height={g.step}
                patternUnits="userSpaceOnUse"
              >
                <circle cx={0} cy={0} r={g.radius * px} fill={g.color} />
              </pattern>
            ),
          )}
        </defs>
        <rect {...background} fill="#eef1f4" />
        <rect
          x={0}
          y={0}
          width={shown.titleBlock.width}
          height={shown.titleBlock.height}
          fill="#ffffff"
        />
        {grid > 0 && grid / px >= 6 ? <rect {...background} fill="url(#te-grid)" /> : null}
        <rect {...background} fill="url(#te-grid-major)" />
        <g data-testid="te-drawing" dangerouslySetInnerHTML={{ __html: markup }} />
        {selection.map((ref) => {
          const box = elementBox(shown, ref, drawOptions);
          if (box === undefined) return null;
          return (
            <rect
              key={ref.type === 'graphic' ? `g${String(ref.index)}` : `f${ref.key}`}
              data-testid="te-selection"
              x={box.minX - 2 * px}
              y={box.minY - 2 * px}
              width={box.maxX - box.minX + 4 * px}
              height={box.maxY - box.minY + 4 * px}
              fill="rgba(43,108,176,0.08)"
              stroke={Accent}
              strokeWidth={px}
              strokeDasharray={`${String(5 * px)} ${String(3 * px)}`}
              pointerEvents="none"
            />
          );
        })}
        {selected === undefined
          ? null
          : handlesOf(shown, selected, drawOptions).map((h) => (
              <rect
                key={h.id}
                data-testid={`te-handle-${h.id}`}
                x={h.point.x - 4 * px}
                y={h.point.y - 4 * px}
                width={8 * px}
                height={8 * px}
                fill="#ffffff"
                stroke={Accent}
                strokeWidth={1.5 * px}
              />
            ))}
        {ghost === null ? null : tool === 'line' ? (
          <line
            x1={ghost.from.x}
            y1={ghost.from.y}
            x2={ghost.to.x}
            y2={ghost.to.y}
            stroke={Accent}
            strokeWidth={2 * px}
            pointerEvents="none"
          />
        ) : (
          <rect
            x={Math.min(ghost.from.x, ghost.to.x)}
            y={Math.min(ghost.from.y, ghost.to.y)}
            width={Math.abs(ghost.to.x - ghost.from.x)}
            height={Math.abs(ghost.to.y - ghost.from.y)}
            fill="none"
            stroke={Accent}
            strokeWidth={2 * px}
            pointerEvents="none"
          />
        )}
        {drag?.kind === 'box' ? (
          <rect
            x={Math.min(drag.from.x, drag.to.x)}
            y={Math.min(drag.from.y, drag.to.y)}
            width={Math.abs(drag.to.x - drag.from.x)}
            height={Math.abs(drag.to.y - drag.from.y)}
            fill="rgba(43,108,176,0.1)"
            stroke={Accent}
            strokeWidth={px}
            pointerEvents="none"
          />
        ) : null}
        {tool !== 'select' && cursor !== null ? (
          <path
            d={`M${String(cursor.x - 6 * px)} ${String(cursor.y)}h${String(12 * px)}M${String(cursor.x)} ${String(cursor.y - 6 * px)}v${String(12 * px)}`}
            stroke={Accent}
            strokeWidth={1.5 * px}
            pointerEvents="none"
          />
        ) : null}
      </svg>
      <div className="draft-cursor" data-testid="te-cursor">
        {cursor === null
          ? ''
          : `x ${formatMm(cursor.x, i18n.language)} mm   y ${formatMm(cursor.y, i18n.language)} mm`}
      </div>
    </div>
  );
}
