import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  computeCabinetLayout,
  computeCabinetWiring,
  computeConnections,
  createCabinet,
  createdEntityIds,
  intersectionArea,
  addDuct,
  addRail,
  moveParts,
  placeDevices,
  removeParts,
} from '@ecad/core';
import type {
  Box,
  CabinetIssue,
  CabinetPartRef,
  ChangeSet,
  Command,
  ConnectivityModel,
  DocumentState,
  EcadError,
  EcadRendererApiM3,
  EcadResult,
  EntityId,
  Point,
} from '@ecad/core/contracts';
import { Modal } from '../ui/Modal';
import { CabinetCanvas, type CabinetCanvasHandle } from './CabinetCanvas';
import { CabinetProperties } from './CabinetProperties';
import {
  DragGrid,
  cabinetRows,
  deviceLabel,
  dropTarget,
  issueParams,
  linearFromDrag,
  partKey,
  partRect,
  partSurfaceId,
  previewDrop,
  previewShift,
  worstSeverity,
  type Preview,
  type TreeRow,
} from './cabinetLogic';
import { LayoutPageDialog } from './LayoutPageDialog';
import { NewCabinetDialog } from './NewCabinetDialog';
import './cabinet.css';

/** Fläche und Auswahl beim Öffnen (Sprung aus „Projekt prüfen“; ohne `part` nur die Fläche). */
export interface CabinetWindowFocus {
  readonly surfaceId: EntityId;
  readonly part?: CabinetPartRef | undefined;
}

export interface CabinetWindowProps {
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel | null;
  readonly api: EcadRendererApiM3;
  readonly initialFocus?: CabinetWindowFocus | undefined;
  readonly execute: (command: Command) => EcadResult<ChangeSet>;
  readonly describe: (error: EcadError) => string;
  readonly undo: () => void;
  readonly redo: () => void;
  readonly onClose: () => void;
}

type Tool = 'select' | 'rail' | 'duct';

/** Laufende Mausgeste. `active` erst ab der Ziehschwelle. */
type Drag = {
  readonly startX: number;
  readonly startY: number;
  readonly active: boolean;
  readonly point: Point | null;
  /** Fangweite in 1/100 mm; 0 = ohne Fang (Alt). */
  readonly snap: number;
} & (
  | { readonly kind: 'device'; readonly deviceId: EntityId; readonly grab: Point }
  | { readonly kind: 'parts'; readonly refs: readonly CabinetPartRef[]; readonly origin: Point }
  | { readonly kind: 'draw'; readonly type: 'rail' | 'duct'; readonly origin: Point }
  | { readonly kind: 'box'; readonly origin: Point }
);

interface Finding {
  readonly key: string;
  readonly code: string;
  readonly severity: CabinetIssue['severity'];
  readonly text: string;
  /** Teil, zu dem der Befund springt; sonst das Betriebsmittel. */
  readonly part: CabinetPartRef | undefined;
  readonly deviceId: EntityId | undefined;
}

const DragThresholdPx = 4;
const SnapPx = 8;
const ductWidth = 4_000;
const railWidth = 3_500;

/** `true`, wenn die Taste einem Eingabefeld oder einem darüberliegenden Dialog gehört. */
function keysBelongElsewhere(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLSelectElement ||
    active instanceof HTMLTextAreaElement ||
    document.querySelectorAll('[role="dialog"]').length > 1
  );
}

/**
 * Fenster „Schaltschrankaufbau“: links Schränke, Flächen und Betriebsmittel, in der Mitte die gewählte
 * Montagefläche, rechts Eigenschaften und Befunde. Jede Änderung ist ein Undo-Schritt.
 */
export function CabinetWindow(props: CabinetWindowProps) {
  const { state, connectivity, execute, describe } = props;
  const { t, i18n } = useTranslation();
  const canvas = useRef<CabinetCanvasHandle>(null);
  const [chosenSurface, setSurfaceId] = useState<EntityId | null>(
    props.initialFocus?.surfaceId ?? null,
  );
  const [selection, setSelection] = useState<readonly CabinetPartRef[]>(
    props.initialFocus?.part === undefined ? [] : [props.initialFocus.part],
  );
  const [device, setDevice] = useState<EntityId | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dialog, setDialog] = useState<'new' | 'layoutPage' | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Nur bei Änderungen am Projekt rechnen, nie bei Mausbewegungen.
  const layout = useMemo(() => computeCabinetLayout(state), [state]);
  const wiring = useMemo(
    () =>
      connectivity === null || state.cabinetDucts.size === 0
        ? null
        : computeCabinetWiring(state, computeConnections(state, connectivity), layout),
    [state, connectivity, layout],
  );
  const rows = useMemo(() => cabinetRows(state), [state]);

  const surfaces = rows.filter((r) => r.type === 'surface');
  const surfaceId =
    chosenSurface !== null && state.cabinetSurfaces.has(chosenSurface)
      ? chosenSurface
      : (surfaces[0]?.id ?? null);
  // Gelöschte Teile (Undo, Entfernen) fallen aus der Auswahl.
  const selected = selection.filter((p) => partSurfaceId(state, p) === surfaceId);
  const selectedDevice =
    device !== null && state.devices.has(device) && state.getPlacementByDevice(device) === undefined
      ? device
      : null;

  const run = (command: Command): ChangeSet | null => {
    const result = execute(command);
    setError(result.ok ? null : describe(result.error));
    return result.ok ? result.value : null;
  };

  const select = (parts: readonly CabinetPartRef[]): void => {
    setSelection(parts);
    setDevice(null);
  };

  const selectPart = (part: CabinetPartRef): void => {
    const surface = partSurfaceId(state, part);
    if (surface !== null) setSurfaceId(surface);
    select([part]);
  };

  // --- Ziehen ---------------------------------------------------------------------------------
  const deviceCenter = (d: Drag & { kind: 'device' }, point: Point): Point => ({
    x: point.x - d.grab.x,
    y: point.y - d.grab.y,
  });
  const dropFor = (d: Drag & { kind: 'device' }) =>
    surfaceId === null || d.point === null
      ? null
      : dropTarget(state, layout, surfaceId, d.deviceId, deviceCenter(d, d.point), d.snap);
  const shiftDelta = (d: Drag & { kind: 'parts' }): Point => ({
    x: Math.round(((d.point?.x ?? d.origin.x) - d.origin.x) / DragGrid) * DragGrid,
    y: Math.round(((d.point?.y ?? d.origin.y) - d.origin.y) / DragGrid) * DragGrid,
  });

  let preview: Preview | null = null;
  let draft: Box | null = null;
  if (drag?.active === true && drag.point !== null) {
    if (drag.kind === 'device') {
      const target = dropFor(drag);
      preview = target === null ? null : previewDrop(state, drag.deviceId, target);
    } else if (drag.kind === 'parts') {
      const delta = shiftDelta(drag);
      const placements = drag.refs.flatMap((r) => (r.type === 'placement' ? [r.id] : []));
      const others = drag.refs.filter((r) => r.type !== 'placement');
      const lines = others.flatMap((r) => {
        const box = partRect(state, layout, r);
        return box === null
          ? []
          : [
              {
                minX: box.minX + delta.x,
                minY: box.minY + delta.y,
                maxX: box.maxX + delta.x,
                maxY: box.maxY + delta.y,
              },
            ];
      });
      const shifted =
        others.length === 0
          ? previewShift(state, placements, delta)
          : { boxes: [], issues: [] as CabinetIssue[] };
      preview = { boxes: [...lines, ...shifted.boxes], issues: shifted.issues };
    } else if (drag.kind === 'draw') {
      const line = linearFromDrag(
        drag.origin,
        drag.point,
        drag.type === 'rail' ? railWidth : ductWidth,
      );
      const width = drag.type === 'rail' ? railWidth : ductWidth;
      const horizontal = line.orientation === 'horizontal';
      draft = {
        minX: line.position.x,
        minY: line.position.y,
        maxX: line.position.x + (horizontal ? line.length : width),
        maxY: line.position.y + (horizontal ? width : line.length),
      };
    } else {
      draft = {
        minX: Math.min(drag.origin.x, drag.point.x),
        minY: Math.min(drag.origin.y, drag.point.y),
        maxX: Math.max(drag.origin.x, drag.point.x),
        maxY: Math.max(drag.origin.y, drag.point.y),
      };
    }
  }

  const finish = (d: Drag): void => {
    if (!d.active || d.point === null || surfaceId === null) return;
    if (d.kind === 'device') {
      const target = dropFor(d);
      if (target === null) return;
      const changes = run(placeDevices([d.deviceId], target));
      if (changes === null) return;
      const id =
        state.getPlacementByDevice(d.deviceId)?.id ??
        createdEntityIds(changes, 'cabinetPlacement')[0];
      if (id !== undefined) select([{ type: 'placement', id }]);
    } else if (d.kind === 'parts') {
      const delta = shiftDelta(d);
      const only = d.refs.length === 1 ? d.refs[0] : undefined;
      if (only?.type === 'placement') {
        // Ein einzelnes Bauteil darf die Schiene wechseln.
        const placement = state.cabinetPlacements.get(only.id);
        const box = partRect(state, layout, only);
        if (placement === undefined || box === null) return;
        const target = dropTarget(
          state,
          layout,
          surfaceId,
          placement.deviceId,
          { x: (box.minX + box.maxX) / 2 + delta.x, y: (box.minY + box.maxY) / 2 + delta.y },
          d.snap,
        );
        run(placeDevices([placement.deviceId], target));
      } else if (delta.x !== 0 || delta.y !== 0) run(moveParts(d.refs, delta));
    } else if (d.kind === 'draw') {
      const width = d.type === 'rail' ? railWidth : ductWidth;
      const line = linearFromDrag(d.origin, d.point, width);
      if (line.length < 2_000) return;
      const base = { surfaceId, ...line };
      const changes = run(
        d.type === 'rail'
          ? addRail({ ...base, profileWidth: width })
          : addDuct({ ...base, faceWidth: width, depth: 6_000, maxFillPercent: null }),
      );
      const kind = d.type === 'rail' ? 'cabinetRail' : 'cabinetDuct';
      const id = changes === null ? undefined : createdEntityIds(changes, kind)[0];
      if (id !== undefined) select([{ type: d.type, id }]);
      setTool('select');
    } else {
      const area = {
        minX: Math.min(d.origin.x, d.point.x),
        minY: Math.min(d.origin.y, d.point.y),
        maxX: Math.max(d.origin.x, d.point.x),
        maxY: Math.max(d.origin.y, d.point.y),
      };
      select(
        layout.items
          .filter((i) => i.surfaceId === surfaceId && intersectionArea(i.box, area) !== null)
          .map((i) => ({ type: 'placement', id: i.placementId })),
      );
    }
  };

  const moveDrag = (d: Drag, event: PointerEvent): Drag => ({
    ...d,
    active:
      d.active || Math.hypot(event.clientX - d.startX, event.clientY - d.startY) > DragThresholdPx,
    point: canvas.current?.toSurface(event.clientX, event.clientY) ?? null,
    snap: event.altKey ? 0 : (canvas.current?.units(SnapPx) ?? 0),
  });

  const dragRef = useRef({ drag, moveDrag, finish });
  useEffect(() => {
    dragRef.current = { drag, moveDrag, finish };
  });
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const move = (event: PointerEvent): void => {
      const current = dragRef.current;
      if (current.drag === null) return;
      setDrag(current.moveDrag(current.drag, event));
    };
    const up = (event: PointerEvent): void => {
      const current = dragRef.current;
      if (current.drag === null) return;
      current.finish(current.moveDrag(current.drag, event));
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [dragging]);

  const onCanvasDown = (
    event: PointerEvent,
    point: Point,
    hits: readonly CabinetPartRef[],
  ): boolean => {
    const base = {
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      point,
      snap: 0,
    };
    if (tool !== 'select') {
      setDrag({ ...base, kind: 'draw', type: tool, origin: point });
      return true;
    }
    const additive = event.ctrlKey || event.shiftKey || event.metaKey;
    const hit = hits[0];
    if (hit === undefined) {
      if (additive) {
        setDrag({ ...base, kind: 'box', origin: point });
        return true;
      }
      select([]);
      return false;
    }
    const isSelected = selected.some((p) => partKey(p) === partKey(hit));
    if (additive) {
      select(isSelected ? selected.filter((p) => partKey(p) !== partKey(hit)) : [...selected, hit]);
      return true;
    }
    const refs = isSelected ? selected : [hit];
    select(refs);
    setDrag({ ...base, kind: 'parts', refs, origin: point });
    return true;
  };

  const startDeviceDrag = (event: React.PointerEvent, deviceId: EntityId): void => {
    if (event.button !== 0 || surfaceId === null) return;
    setDrag({
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      point: null,
      snap: 0,
      kind: 'device',
      deviceId,
      grab: { x: 0, y: 0 },
    });
  };

  // --- Tastatur -------------------------------------------------------------------------------
  const onKey = (event: KeyboardEvent): void => {
    if (keysBelongElsewhere() || surfaceId === null || selected.length === 0) return;
    const step = event.shiftKey ? 1_000 : 100;
    const arrows: Record<string, Point> = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    };
    const delta = arrows[event.key];
    if (delta !== undefined) {
      event.preventDefault();
      // Bauteile auf Schienen gehen nur längs: quer dazu entsteht kein Undo-Schritt.
      const movable = selected.some((p) => {
        if (p.type !== 'placement') return true;
        const mount = state.cabinetPlacements.get(p.id)?.mount;
        if (mount?.type !== 'rail') return true;
        const horizontal = state.cabinetRails.get(mount.railId)?.orientation === 'horizontal';
        return (horizontal ? delta.x : delta.y) !== 0;
      });
      if (movable) run(moveParts(selected, delta));
    } else if (event.key === 'Delete') {
      event.preventDefault();
      if (run(removeParts(selected)) !== null) select([]);
    } else if (event.key.toLowerCase() === 'r' && !event.ctrlKey && selected.length === 1) {
      const part = selected[0];
      const placement =
        part?.type === 'placement' ? state.cabinetPlacements.get(part.id) : undefined;
      if (placement?.mount.type !== 'surface') return;
      event.preventDefault();
      const rotation = ((placement.mount.rotation + 90_000) % 360_000) as 0 | 90_000;
      run(placeDevices([placement.deviceId], { ...placement.mount, rotation }));
    }
  };
  const keyRef = useRef(onKey);
  useEffect(() => {
    keyRef.current = onKey;
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      keyRef.current(event);
    };
    window.addEventListener('keydown', listener);
    return () => {
      window.removeEventListener('keydown', listener);
    };
  }, []);

  // Menü und Strg+Z/Y: die Anwendung reicht Befehle bei offenem Fenster nicht weiter.
  const { api, undo, redo } = props;
  useEffect(
    () =>
      api.document.onMenuCommand(({ command }) => {
        if (document.querySelectorAll('[role="dialog"]').length > 1) return;
        const active = document.activeElement;
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
        if (command === 'undo') undo();
        else if (command === 'redo') redo();
      }),
    [api, undo, redo],
  );

  // --- Befunde --------------------------------------------------------------------------------
  const language = i18n.language;
  const ruleText = (issue: CabinetIssue): string =>
    t(`ruleCheck.cabinet.${issue.code}`, issueParams(state, issue, language));
  const overfilled = [...(wiring?.cabinets.values() ?? [])].flatMap((c) =>
    c.ducts.filter((d) => d.exceeded),
  );
  const order = { error: 0, warning: 1, info: 2 } as const;
  const findings = [
    ...layout.issues.map((issue, i): Finding => ({
      key: `issue-${String(i)}`,
      code: issue.code,
      severity: issue.severity,
      text: ruleText(issue),
      part: issue.parts.find((p) => p.type === 'placement') ?? issue.parts[0],
      deviceId: issue.parts.length === 0 ? issue.deviceIds[0] : undefined,
    })),
    ...overfilled.map((fill): Finding => {
      const duct = state.cabinetDucts.get(fill.ductId);
      const surface = duct === undefined ? undefined : state.cabinetSurfaces.get(duct.surfaceId);
      const cabinet = surface === undefined ? undefined : state.cabinets.get(surface.cabinetId);
      const percent = (fill.fillPermille / 10).toFixed(1);
      return {
        key: `fill-${fill.ductId}`,
        code: 'ductOverfilled',
        severity: 'warning',
        text: t('ruleCheck.cabinet.ductOverfilled', {
          name: `${cabinet?.name ?? ''}, ${surface?.name ?? ''}`,
          code: duct?.name ?? '',
          numbers: `${language.startsWith('de') ? percent.replace('.', ',') : percent} / ${String(fill.limitPercent)}`,
        }),
        part: { type: 'duct', id: fill.ductId },
        deviceId: undefined,
      };
    }),
  ].sort((a, b) => order[a.severity] - order[b.severity]);

  const surfaceIssues = layout.issues.filter((i) => i.surfaceId === surfaceId);
  const selectedKeys = new Set(selected.map(partKey));

  // --- Baum -----------------------------------------------------------------------------------
  const treeRow = (row: TreeRow) => {
    switch (row.type) {
      case 'cabinet':
        return (
          <li key={row.id} className="cabinet-tree-cabinet" data-testid="cabinet-tree-cabinet">
            {row.label}
          </li>
        );
      case 'surface':
        return (
          <li key={row.id}>
            <button
              type="button"
              data-testid="cabinet-tree-surface"
              data-label={row.label}
              className={row.id === surfaceId ? 'level1 current' : 'level1'}
              onClick={() => {
                setSurfaceId(row.id);
                select([]);
              }}
            >
              {row.label}
            </button>
          </li>
        );
      case 'rail':
      case 'duct': {
        const part: CabinetPartRef = { type: row.type, id: row.id };
        return (
          <li key={row.id}>
            <button
              type="button"
              data-testid={`cabinet-tree-${row.type}`}
              data-label={row.label}
              className={selectedKeys.has(partKey(part)) ? 'level2 selected' : 'level2'}
              onClick={() => {
                selectPart(part);
              }}
            >
              {t(`cabinet.${row.type}`)} {row.label}
            </button>
          </li>
        );
      }
      case 'group':
        return (
          <li key={`${row.cabinetId}-${row.id}`} className="cabinet-tree-group">
            {t(`cabinet.group.${row.id}`)}
          </li>
        );
      case 'device': {
        const placementId = row.placementId;
        const active =
          placementId === null
            ? selectedDevice === row.deviceId
            : selectedKeys.has(`placement:${placementId}`);
        return (
          <li key={row.deviceId}>
            <button
              type="button"
              data-testid={placementId === null ? 'cabinet-tree-unplaced' : 'cabinet-tree-device'}
              data-label={row.label}
              className={active ? 'level2 selected' : 'level2'}
              onPointerDown={(e) => {
                if (placementId === null) startDeviceDrag(e, row.deviceId);
              }}
              onClick={() => {
                if (placementId === null) {
                  setDevice(row.deviceId);
                  setSelection([]);
                } else selectPart({ type: 'placement', id: placementId });
              }}
            >
              {row.label === '' ? t('devices.unnamed') : row.label}
            </button>
          </li>
        );
      }
      case 'notMounted':
        return (
          <li key={row.deviceId} className="cabinet-tree-out" data-testid="cabinet-tree-out">
            <span>{row.label}</span>
            <button
              type="button"
              data-testid="cabinet-remount"
              data-label={row.label}
              onClick={() => {
                run(removeParts([{ type: 'placement', id: row.placementId }]));
              }}
            >
              {t('cabinet.remount')}
            </button>
          </li>
        );
    }
  };

  return (
    <>
      <Modal
        title={t('cabinet.window.title')}
        testId="cabinet-window"
        onClose={() => {
          if (drag !== null) setDrag(null);
          else if (tool !== 'select') setTool('select');
          else props.onClose();
        }}
        error={error}
        wide
      >
        <div className="cabinet-toolbar">
          <button
            type="button"
            data-testid="cabinet-new"
            onClick={() => {
              setDialog('new');
            }}
          >
            {t('cabinet.window.new')}
          </button>
          {(['select', 'rail', 'duct'] as const).map((id) => (
            <button
              key={id}
              type="button"
              data-testid={`cabinet-tool-${id}`}
              aria-pressed={tool === id}
              className={tool === id ? 'active' : undefined}
              disabled={surfaceId === null}
              onClick={() => {
                setTool(id);
              }}
            >
              {t(`cabinet.tool.${id}`)}
            </button>
          ))}
          <button
            type="button"
            data-testid="cabinet-fit"
            onClick={() => {
              canvas.current?.fit();
            }}
          >
            {t('cabinet.window.fit')}
          </button>
          <button
            type="button"
            aria-label={t('cabinet.window.zoomIn')}
            onClick={() => {
              canvas.current?.zoom(1.25);
            }}
          >
            +
          </button>
          <button
            type="button"
            aria-label={t('cabinet.window.zoomOut')}
            onClick={() => {
              canvas.current?.zoom(0.8);
            }}
          >
            −
          </button>
          <span className="spacer" />
          <button type="button" data-testid="cabinet-undo" onClick={undo}>
            {t('cabinet.window.undo')}
          </button>
          <button type="button" data-testid="cabinet-redo" onClick={redo}>
            {t('cabinet.window.redo')}
          </button>
          <button
            type="button"
            data-testid="cabinet-layout-page"
            disabled={state.cabinetSurfaces.size === 0}
            onClick={() => {
              setDialog('layoutPage');
            }}
          >
            {t('cabinet.window.layoutPage')}
          </button>
        </div>
        <div className="cabinet-split">
          <div className="cabinet-tree" data-testid="cabinet-tree">
            {rows.length === 0 ? (
              <p className="hint" data-testid="cabinet-empty">
                {t('cabinet.empty')}
              </p>
            ) : (
              <ul>{rows.map(treeRow)}</ul>
            )}
          </div>
          <div className="cabinet-middle">
            {surfaceId === null ? (
              <p className="hint">{t('cabinet.empty')}</p>
            ) : (
              <CabinetCanvas
                ref={canvas}
                state={state}
                layout={layout}
                surfaceId={surfaceId}
                selection={selected}
                issues={surfaceIssues}
                preview={preview}
                draft={draft}
                drawing={tool !== 'select'}
                onDown={onCanvasDown}
              />
            )}
            <div
              hidden={surfaceId === null}
              className={`cabinet-status ${preview === null ? '' : worstSeverity(preview.issues)}`}
              data-testid="cabinet-status"
              aria-live="polite"
            >
              {preview !== null
                ? preview.issues.length === 0
                  ? t('cabinet.status.free')
                  : preview.issues.map(ruleText).join(' · ')
                : drag?.kind === 'device' && drag.active
                  ? deviceLabel(state, drag.deviceId)
                  : tool !== 'select'
                    ? t(`cabinet.status.${tool}`)
                    : t('cabinet.status.select')}
            </div>
          </div>
          <div className="cabinet-side">
            <div className="cabinet-props">
              {surfaceId === null ? null : (
                <CabinetProperties
                  state={state}
                  layout={layout}
                  wiring={wiring}
                  surfaceId={surfaceId}
                  selection={selected}
                  deviceId={selectedDevice}
                  run={run}
                  reportInvalid={() => {
                    setError(t('cabinet.invalidNumber'));
                  }}
                  onSelect={select}
                />
              )}
            </div>
            <div className="cabinet-findings">
              <h3>{t('cabinet.findings', { number: findings.length })}</h3>
              <ul>
                {findings.map((f) => (
                  <li key={f.key}>
                    <button
                      type="button"
                      className={f.severity}
                      data-testid="cabinet-finding"
                      data-code={f.code}
                      onClick={() => {
                        if (f.part !== undefined) selectPart(f.part);
                        else if (f.deviceId !== undefined) {
                          setDevice(f.deviceId);
                          setSelection([]);
                        }
                      }}
                    >
                      {t(`cabinet.severity.${f.severity}`)}: {f.text}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </Modal>
      {dialog === 'new' ? (
        <NewCabinetDialog
          state={state}
          onClose={() => {
            setDialog(null);
          }}
          onCreate={(input) => {
            const result = execute(createCabinet(input));
            if (!result.ok) return describe(result.error);
            setSurfaceId(createdEntityIds(result.value, 'cabinetSurface')[0] ?? null);
            select([]);
            setError(null);
            setDialog(null);
            return null;
          }}
        />
      ) : null}
      {dialog === 'layoutPage' ? (
        <LayoutPageDialog
          state={state}
          onClose={() => {
            setDialog(null);
          }}
          onCreate={(command) => {
            const result = execute(command);
            return result.ok ? null : describe(result.error);
          }}
        />
      ) : null}
    </>
  );
}
