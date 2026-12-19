import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildSymbolPreview } from '@ecad/render';
import { SymbolDefaults, type EcadResult } from '@ecad/core';
import type {
  ConnectionDirection,
  Point,
  SymbolDefinition,
  SymbolElementRef,
  SymbolGraphic,
  SymbolTextSource,
} from '@ecad/core';
import {
  addConnection,
  addGraphic,
  addTextSlot,
  elementBox,
  elementsInBox,
  hitTestDraft,
  moveElements,
  snapInDraft,
  snapToGrid,
} from '@ecad/symbols';
import { renderCommand } from '../symbols/SymbolPreviewSvg';
import {
  makeArc,
  makeCircle,
  makeLine,
  makePolyline,
  makeRectangle,
  makeText,
  makeTextSlot,
  nextDirection,
  sameRef,
  type DraftTool,
} from './draftOps';

export interface ToolOptions {
  readonly text: string;
  readonly textHeight: number;
  readonly direction: ConnectionDirection;
  readonly connectionName: string;
  readonly slotSource: SymbolTextSource;
}

export interface DraftCanvasProps {
  readonly draft: SymbolDefinition;
  readonly connectionGrid: number;
  readonly tool: DraftTool;
  readonly options: ToolOptions;
  readonly selection: readonly SymbolElementRef[];
  /** Führt eine Änderung als einen Undo-Schritt aus; `false` = abgelehnt (Meldung zeigt der Aufrufer). */
  readonly run: (
    labelKey: string,
    change: (draft: SymbolDefinition) => EcadResult<SymbolDefinition>,
  ) => boolean;
  readonly onSelection: (selection: readonly SymbolElementRef[]) => void;
  readonly onDirection: (direction: ConnectionDirection) => void;
  readonly onTool: (tool: DraftTool) => void;
  readonly fitSignal: number;
}

const BaseWidth = 4800;
const BaseHeight = 3200;
const StrokeColor = '#1f2933';
const GhostColor = '#2b6cb0';
const MinZoom = 0.25;
const MaxZoom = 16;
const DirectionVectors: Record<ConnectionDirection, Point> = {
  up: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

type Drag =
  | { readonly kind: 'move'; readonly start: Point; delta: Point }
  | { readonly kind: 'box'; readonly from: Point; to: Point }
  | { readonly kind: 'pan'; readonly lastX: number; readonly lastY: number };

interface View {
  readonly cx: number;
  readonly cy: number;
  readonly zoom: number;
}

const NoPoints: readonly Point[] = [];
const unit = (value: number, step: number): number => Math.round(value / step) * step;

function fitView(current: SymbolDefinition): View {
  let minX = -800;
  let minY = -800;
  let maxX = 800;
  let maxY = 800;
  const refs: SymbolElementRef[] = [
    ...current.graphics.map((_, index): SymbolElementRef => ({ type: 'graphic', index })),
    ...current.connections.map((_, index): SymbolElementRef => ({ type: 'connection', index })),
  ];
  for (const ref of refs) {
    const box = elementBox(current, ref);
    if (box === undefined) continue;
    minX = Math.min(minX, box.minX);
    minY = Math.min(minY, box.minY);
    maxX = Math.max(maxX, box.maxX);
    maxY = Math.max(maxY, box.maxY);
  }
  const zoom = Math.max(
    MinZoom,
    Math.min(MaxZoom, BaseWidth / ((maxX - minX) * 1.4), BaseHeight / ((maxY - minY) * 1.4)),
  );
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, zoom: Math.min(zoom, 2) };
}

/** Zeichenfläche des Symbol-Editors (SVG, lokale Koordinaten in 1/100 mm). */
export function DraftCanvas(props: DraftCanvasProps) {
  const { draft, connectionGrid, tool, options, selection, run } = props;
  const svgRef = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>({ cx: 0, cy: 0, zoom: 1 });
  const [cursor, setCursor] = useState<{ point: Point; kind: string } | null>(null);
  const [pendingState, setPendingState] = useState<{
    readonly tool: DraftTool;
    readonly points: readonly Point[];
  }>({ tool, points: [] });
  const pending = pendingState.tool === tool ? pendingState.points : NoPoints;
  const setPending = useCallback(
    (points: readonly Point[]): void => {
      setPendingState({ tool, points });
    },
    [tool],
  );
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const downRef = useRef<{ x: number; y: number; started: boolean } | null>(null);
  const latest = useRef({ ...props, pending, view });
  useEffect(() => {
    latest.current = { ...props, pending, view };
  });

  const width = BaseWidth / view.zoom;
  const height = BaseHeight / view.zoom;
  const viewBox = `${String(view.cx - width / 2)} ${String(view.cy - height / 2)} ${String(width)} ${String(height)}`;

  const toLocal = useCallback((clientX: number, clientY: number): Point => {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (svg === null || matrix === null || matrix === undefined) return { x: 0, y: 0 };
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const local = point.matrixTransform(matrix.inverse());
    return { x: local.x, y: local.y };
  }, []);

  /** Pixel pro Einheit (für Fangradius und Klickschwelle). */
  const pixelsPerUnit = (): number => svgRef.current?.getScreenCTM()?.a ?? 0.1;

  const snap = useCallback(
    (raw: Point, forTool: DraftTool): { point: Point; kind: string } => {
      if (forTool === 'connection') return { point: snapToGrid(raw, connectionGrid), kind: 'grid' };
      const result = snapInDraft(latest.current.draft, raw, {
        grid: SymbolDefaults.drawingGrid,
        tolerance: 10 / pixelsPerUnit(),
      });
      return { point: result.point, kind: result.kind };
    },
    [connectionGrid],
  );

  // Ansicht: „Alles zeigen“ (beim Öffnen und auf Anforderung)
  const [fitSeen, setFitSeen] = useState(-1);
  if (fitSeen !== props.fitSignal) {
    setFitSeen(props.fitSignal);
    setView(fitView(draft));
  }

  const commit = useCallback(
    (labelKey: string, graphic: SymbolGraphic | null): void => {
      if (graphic === null) return;
      run(labelKey, (d) => addGraphic(d, graphic));
    },
    [run],
  );

  const finishPolyline = useCallback(
    (points: readonly Point[], closed: boolean): void => {
      setPending([]);
      commit('symbolEditor.undo.polyline', makePolyline(points, closed));
    },
    [commit, setPending],
  );

  // Tastatur: Esc bricht ab, Enter schließt die Polylinie, Leertaste dreht die Anschlussrichtung.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return;
      }
      const current = latest.current;
      if (event.key === 'Escape' && current.pending.length > 0) {
        event.stopImmediatePropagation();
        event.preventDefault();
        setPending([]);
      } else if (event.key === 'Enter' && current.tool === 'polyline') {
        if (current.pending.length >= 2) {
          event.preventDefault();
          finishPolyline(current.pending, false);
        }
      } else if (event.key === ' ' && current.tool === 'connection') {
        event.preventDefault();
        event.stopImmediatePropagation();
        current.onDirection(nextDirection(current.options.direction));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [finishPolyline, setPending]);

  const selectionDelta = useCallback((from: Point, to: Point): Point => {
    const current = latest.current;
    const hasConnection = current.selection.some((r) => r.type === 'connection');
    const step = hasConnection ? current.connectionGrid : SymbolDefaults.drawingGrid;
    return { x: unit(to.x - from.x, step) + 0, y: unit(to.y - from.y, step) + 0 };
  }, []);

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (event.button === 1) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const next: Drag = { kind: 'pan', lastX: event.clientX, lastY: event.clientY };
      dragRef.current = next;
      setDrag(next);
      return;
    }
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const raw = toLocal(event.clientX, event.clientY);
    downRef.current = { x: event.clientX, y: event.clientY, started: false };
    if (tool === 'select') {
      const hits = hitTestDraft(draft, raw, 8 / pixelsPerUnit());
      const hit = hits[0];
      if (hit !== undefined) {
        const already = selection.some((r) => sameRef(r, hit));
        if (event.shiftKey) {
          props.onSelection(
            already ? selection.filter((r) => !sameRef(r, hit)) : [...selection, hit],
          );
        } else if (!already) {
          props.onSelection([hit]);
        }
        if (!event.shiftKey || !already) {
          const next: Drag = { kind: 'move', start: raw, delta: { x: 0, y: 0 } };
          dragRef.current = next;
          setDrag(next);
        }
      } else {
        if (!event.shiftKey) props.onSelection([]);
        const next: Drag = { kind: 'box', from: raw, to: raw };
        dragRef.current = next;
        setDrag(next);
      }
      return;
    }
    if (pending.length === 0 && (tool === 'line' || tool === 'rectangle' || tool === 'circle')) {
      downRef.current = { x: event.clientX, y: event.clientY, started: true };
      setPending([snap(raw, tool).point]);
    }
  };

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>): void => {
    const current = dragRef.current;
    if (current?.kind === 'pan') {
      const scale = pixelsPerUnit();
      const dx = (event.clientX - current.lastX) / scale;
      const dy = (event.clientY - current.lastY) / scale;
      const next: Drag = { kind: 'pan', lastX: event.clientX, lastY: event.clientY };
      dragRef.current = next;
      setView((v) => ({ ...v, cx: v.cx - dx, cy: v.cy - dy }));
      return;
    }
    const raw = toLocal(event.clientX, event.clientY);
    setCursor(snap(raw, tool));
    if (current?.kind === 'move') {
      current.delta = selectionDelta(current.start, raw);
      setDrag({ ...current });
    } else if (current?.kind === 'box') {
      current.to = raw;
      setDrag({ ...current });
    }
  };

  const completeShape = (point: Point): void => {
    const first = pending[0];
    if (first === undefined) return;
    switch (tool) {
      case 'line':
        setPending([]);
        commit('symbolEditor.undo.line', makeLine(first, point));
        break;
      case 'rectangle':
        setPending([]);
        commit('symbolEditor.undo.rectangle', makeRectangle(first, point));
        break;
      case 'circle':
        setPending([]);
        commit('symbolEditor.undo.circle', makeCircle(first, point));
        break;
      default:
        break;
    }
  };

  const onPointerUp = (event: React.PointerEvent<SVGSVGElement>): void => {
    const endedDrag = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    const down = downRef.current;
    downRef.current = null;
    if (endedDrag?.kind === 'pan' || event.button !== 0) return;
    const raw = toLocal(event.clientX, event.clientY);
    if (tool === 'select') {
      if (endedDrag?.kind === 'move' && (endedDrag.delta.x !== 0 || endedDrag.delta.y !== 0)) {
        const { x, y } = endedDrag.delta;
        run('symbolEditor.undo.move', (d) => moveElements(d, selection, x, y, connectionGrid));
      } else if (endedDrag?.kind === 'box') {
        const moved =
          Math.hypot(endedDrag.to.x - endedDrag.from.x, endedDrag.to.y - endedDrag.from.y) *
          pixelsPerUnit();
        if (moved > 4) {
          const box = {
            minX: Math.min(endedDrag.from.x, endedDrag.to.x),
            minY: Math.min(endedDrag.from.y, endedDrag.to.y),
            maxX: Math.max(endedDrag.from.x, endedDrag.to.x),
            maxY: Math.max(endedDrag.from.y, endedDrag.to.y),
          };
          const found = elementsInBox(
            draft,
            box,
            endedDrag.to.x < endedDrag.from.x ? 'crossing' : 'inside',
          );
          props.onSelection(
            event.shiftKey
              ? [...selection, ...found.filter((r) => !selection.some((s) => sameRef(s, r)))]
              : found,
          );
        }
      }
      return;
    }
    const point = snap(raw, tool).point;
    switch (tool) {
      case 'line':
      case 'rectangle':
      case 'circle': {
        if (down?.started === true) {
          const travelled = Math.hypot(event.clientX - down.x, event.clientY - down.y);
          if (travelled > 6) completeShape(point);
        } else if (pending.length > 0) {
          completeShape(point);
        }
        break;
      }
      case 'polyline': {
        const last = pending[pending.length - 1];
        const first = pending[0];
        if (
          first !== undefined &&
          pending.length >= 3 &&
          point.x === first.x &&
          point.y === first.y
        ) {
          finishPolyline(pending, true);
        } else if (last?.x !== point.x || last.y !== point.y) {
          setPending([...pending, point]);
        }
        break;
      }
      case 'arc': {
        const next = [...pending, point];
        if (next.length < 3) {
          setPending(next);
        } else {
          setPending([]);
          const [center, start, end] = next;
          if (center !== undefined && start !== undefined && end !== undefined) {
            commit('symbolEditor.undo.arc', makeArc(center, start, end));
          }
        }
        break;
      }
      case 'text':
        commit('symbolEditor.undo.text', makeText(point, options.text, options.textHeight));
        break;
      case 'connection':
        run('symbolEditor.undo.connection', (d) =>
          addConnection(d, connectionGrid, {
            position: point,
            direction: options.direction,
            defaultName: options.connectionName,
          }),
        );
        break;
      case 'textSlot':
        run('symbolEditor.undo.textSlot', (d) =>
          addTextSlot(d, makeTextSlot(d, options.slotSource, point)),
        );
        break;
      default:
        break;
    }
  };

  const onDoubleClick = (): void => {
    if (tool === 'polyline') {
      // Die beiden Klicks haben den Endpunkt (doppelt) angehängt.
      const unique = pending.filter(
        (p, i) => i === 0 || p.x !== pending[i - 1]?.x || p.y !== pending[i - 1]?.y,
      );
      if (unique.length >= 2) finishPolyline(unique, false);
    }
  };

  const onWheel = (event: React.WheelEvent<SVGSVGElement>): void => {
    const p = toLocal(event.clientX, event.clientY);
    const factor = event.deltaY < 0 ? 1.2 : 1 / 1.2;
    setView((v) => {
      const zoom = Math.max(MinZoom, Math.min(MaxZoom, v.zoom * factor));
      const f = zoom / v.zoom;
      return { zoom, cx: p.x - (p.x - v.cx) / f, cy: p.y - (p.y - v.cy) / f };
    });
  };

  // --- Darstellung --------------------------------------------------------------------------
  const shown = useMemo<SymbolDefinition>(() => {
    if (drag?.kind === 'move' && (drag.delta.x !== 0 || drag.delta.y !== 0)) {
      const moved = moveElements(draft, selection, drag.delta.x, drag.delta.y, connectionGrid);
      if (moved.ok) return moved.value;
    }
    return draft;
  }, [draft, drag, selection, connectionGrid]);

  const preview = useMemo(() => buildSymbolPreview(shown, { color: StrokeColor }), [shown]);

  const ghost = useMemo(() => {
    const point = cursor?.point;
    const first = pending[0];
    if (point === undefined || first === undefined) return null;
    let graphic: SymbolGraphic | null = null;
    if (tool === 'line') graphic = makeLine(first, point);
    else if (tool === 'rectangle') graphic = makeRectangle(first, point);
    else if (tool === 'circle') graphic = makeCircle(first, point);
    else if (tool === 'polyline') graphic = makePolyline([...pending, point], false);
    else if (tool === 'arc') {
      graphic =
        pending.length === 1 ? makeLine(first, point) : makeArc(first, pending[1] ?? point, point);
    }
    if (graphic === null) return null;
    return buildSymbolPreview(
      { ...draft, graphics: [graphic], connections: [], textSlots: [] },
      { color: GhostColor },
    );
  }, [cursor, pending, tool, draft]);

  const r = 1 / Math.max(view.zoom, 0.01);
  const minorGrid = view.zoom >= 2;

  return (
    <div className="draft-canvas-wrap">
      <svg
        ref={svgRef}
        className="draft-canvas"
        data-testid="draft-canvas"
        data-tool={tool}
        data-zoom={view.zoom.toFixed(3)}
        data-pending={pending.length}
        viewBox={viewBox}
        preserveAspectRatio="xMidYMid meet"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          setCursor(null);
        }}
        onDoubleClick={onDoubleClick}
        onWheel={onWheel}
        onContextMenu={(event) => {
          event.preventDefault();
        }}
      >
        <defs>
          <pattern
            id="draft-grid-major"
            x={0}
            y={0}
            width={connectionGrid}
            height={connectionGrid}
            patternUnits="userSpaceOnUse"
          >
            <circle cx={0} cy={0} r={9 * r} fill="#9aa5b1" />
          </pattern>
          <pattern
            id="draft-grid-minor"
            x={0}
            y={0}
            width={SymbolDefaults.drawingGrid}
            height={SymbolDefaults.drawingGrid}
            patternUnits="userSpaceOnUse"
          >
            <circle cx={0} cy={0} r={4 * r} fill="#d5dbe1" />
          </pattern>
        </defs>
        <rect
          x={view.cx - width}
          y={view.cy - height}
          width={2 * width}
          height={2 * height}
          fill="#ffffff"
        />
        {minorGrid ? (
          <rect
            x={view.cx - width}
            y={view.cy - height}
            width={2 * width}
            height={2 * height}
            fill="url(#draft-grid-minor)"
          />
        ) : null}
        <rect
          x={view.cx - width}
          y={view.cy - height}
          width={2 * width}
          height={2 * height}
          fill="url(#draft-grid-major)"
        />
        <line x1={-200} y1={0} x2={200} y2={0} stroke="#c0392b" strokeWidth={4 * r} />
        <line x1={0} y1={-200} x2={0} y2={200} stroke="#c0392b" strokeWidth={4 * r} />
        <g data-testid="draft-drawing">{preview.commands.map(renderCommand)}</g>
        {shown.connections.map((c) => {
          const v = DirectionVectors[c.direction];
          return (
            <g key={c.id} data-testid="draft-connection" data-connection-id={c.id}>
              <line
                x1={c.position.x}
                y1={c.position.y}
                x2={c.position.x + v.x * 250}
                y2={c.position.y + v.y * 250}
                stroke="#d9480f"
                strokeWidth={12 * r}
              />
              <circle cx={c.position.x} cy={c.position.y} r={45} fill="#d9480f" />
            </g>
          );
        })}
        {shown.textSlots.map((slot) => (
          <rect
            key={slot.key}
            x={slot.position.x - 20}
            y={slot.position.y - 20}
            width={40}
            height={40}
            fill="#2f9e44"
            transform={`rotate(45 ${String(slot.position.x)} ${String(slot.position.y)})`}
          />
        ))}
        {selection.map((ref) => {
          const box = elementBox(shown, ref);
          if (box === undefined) return null;
          return (
            <rect
              key={`${ref.type}${String(ref.index)}`}
              data-testid="draft-selection"
              x={box.minX - 60}
              y={box.minY - 60}
              width={box.maxX - box.minX + 120}
              height={box.maxY - box.minY + 120}
              fill="rgba(43,108,176,0.08)"
              stroke="#2b6cb0"
              strokeWidth={8 * r}
              strokeDasharray={`${String(40 * r)} ${String(30 * r)}`}
              pointerEvents="none"
            />
          );
        })}
        {ghost === null ? null : <g pointerEvents="none">{ghost.commands.map(renderCommand)}</g>}
        {drag?.kind === 'box' ? (
          <rect
            x={Math.min(drag.from.x, drag.to.x)}
            y={Math.min(drag.from.y, drag.to.y)}
            width={Math.abs(drag.to.x - drag.from.x)}
            height={Math.abs(drag.to.y - drag.from.y)}
            fill="rgba(43,108,176,0.1)"
            stroke="#2b6cb0"
            strokeWidth={6 * r}
            pointerEvents="none"
          />
        ) : null}
        {tool !== 'select' && cursor !== null ? (
          <g pointerEvents="none" data-testid="draft-snap" data-snap-kind={cursor.kind}>
            <line
              x1={cursor.point.x - 70}
              y1={cursor.point.y}
              x2={cursor.point.x + 70}
              y2={cursor.point.y}
              stroke={cursor.kind === 'grid' ? GhostColor : '#d9480f'}
              strokeWidth={8 * r}
            />
            <line
              x1={cursor.point.x}
              y1={cursor.point.y - 70}
              x2={cursor.point.x}
              y2={cursor.point.y + 70}
              stroke={cursor.kind === 'grid' ? GhostColor : '#d9480f'}
              strokeWidth={8 * r}
            />
          </g>
        ) : null}
      </svg>
      <div className="draft-cursor" data-testid="draft-cursor">
        {cursor === null
          ? ''
          : `x ${(cursor.point.x / 100).toFixed(2)} mm   y ${(cursor.point.y / 100).toFixed(2)} mm`}
      </div>
    </div>
  );
}
