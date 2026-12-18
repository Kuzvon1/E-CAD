import {
  approximateTextMetrics,
  createObjects,
  deleteObjects,
  getOrderedPages,
  moveObjects,
  type BoundPageQueries,
} from '@ecad/core';
import { buildObjectItems, buildPageDisplayList, panBy, wheelFactor, zoomAt } from '@ecad/render';
import type {
  Box,
  Command,
  DisplayItem,
  DocumentState,
  EcadError,
  EcadResult,
  EntityChange,
  EntityId,
  Language,
  OverlayState,
  PageDisplayList,
  PageRenderer,
  ProjectInfo,
  Transaction,
  Unsubscribe,
  Vec2,
  ViewOptions,
} from '@ecad/core/contracts';
import type { DocumentAdapter } from '../document/DocumentAdapter';
import { buildInteractionList, LodMinItems } from './interactionLod';
import {
  buildObject,
  previewCommands,
  requiredPoints,
  type DrawingToolKind,
  type ToolKind,
} from './tools';
import type { Point } from './types';

/** 100 % = 1:1 bei 96 dpi: Bildschirmpixel je 1/100 mm. */
export const ScaleAt100Percent = 96 / 25.4 / 100;

/** Pixelabstände für Treffer, Fang und Ziehschwelle. */
const HitTolerancePx = 6;
const SnapRadiusPx = 10;
const DragThresholdPx = 3;

export interface EditorStatus {
  readonly pageId: EntityId | null;
  readonly tool: ToolKind;
  readonly cursor: Vec2 | null;
  readonly zoomPercent: number;
  readonly objectCount: number;
  readonly selectionCount: number;
  readonly gridVisible: boolean;
  readonly snapEnabled: boolean;
  /** Hinweis des aktiven Werkzeugs (Anzahl bisher geklickter Punkte). */
  readonly toolPoints: number;
}

export interface EditorContext {
  readonly projectInfo: ProjectInfo | null;
  readonly translate: (key: string) => string;
  readonly language: Language;
}

export interface EditorCallbacks {
  /** Fragt den Text für das Text-Werkzeug ab; `null` = abgebrochen. */
  promptText(): Promise<string | null>;
  /** Fehler eines Befehls (gesperrter Layer, ungültige Änderung …). */
  onError(error: EcadError): void;
}

export interface EditorControllerDeps {
  readonly adapter: DocumentAdapter;
  readonly renderer: PageRenderer;
  readonly getContext: () => EditorContext;
  readonly callbacks: EditorCallbacks;
  /** Abstand der Seitenränder zum Rand des Viewports beim Einpassen ist Sache des Renderers. */
  readonly requestFrame?: (cb: () => void) => number;
}

type Interaction =
  | { readonly type: 'idle' }
  | { readonly type: 'pan'; lastX: number; lastY: number }
  | {
      readonly type: 'press';
      readonly startPx: Vec2;
      readonly startPage: Vec2;
      readonly hitId: EntityId | null;
      readonly shift: boolean;
    }
  | {
      readonly type: 'box';
      readonly startPx: Vec2;
      readonly startPage: Vec2;
      readonly shift: boolean;
    }
  | {
      readonly type: 'move';
      readonly tx: Transaction;
      readonly ids: readonly EntityId[];
      readonly startPage: Vec2;
      applied: Vec2;
    };

/**
 * Bedienlogik der Zeichenfläche (ohne React): Werkzeuge, Auswahl, Kamera, Fang, Vorschau.
 * Alle Änderungen am Dokument laufen über Commands des `DocumentAdapter`.
 */
export class EditorController {
  readonly #deps: EditorControllerDeps;
  #tool: ToolKind = 'select';
  #points: Point[] = [];
  #pageId: EntityId | null = null;
  #selected = new Set<EntityId>();
  #hover: EntityId | null = null;
  #cursor: Vec2 | null = null;
  #cursorPage: Vec2 | null = null;
  #snapMarker: OverlayState['snapMarker'] = null;
  #box: OverlayState['selectionBox'] = null;
  #interaction: Interaction = { type: 'idle' };
  #gridVisible = true;
  /** Volle Display-Liste der Seite und deren vereinfachte Fassung für laufende Zoom-/Pan-Gesten. */
  #fullList: PageDisplayList | null = null;
  #lightList: PageDisplayList | null | undefined;
  #lodActive = false;
  #lodTimer: ReturnType<typeof setTimeout> | null = null;
  #snapEnabled = true;
  #fitMode = true;
  #spaceDown = false;
  #generation = -1;
  #viewport = { width: 0, height: 0, devicePixelRatio: 1 };
  #promptOpen = false;
  #offState: Unsubscribe | null = null;
  #offAdapter: Unsubscribe | null = null;
  readonly #statusListeners = new Set<() => void>();
  #statusScheduled = false;
  #status: EditorStatus;
  #ready = false;
  readonly #readyListeners = new Set<() => void>();

  constructor(deps: EditorControllerDeps) {
    this.#deps = deps;
    this.#status = this.#computeStatus();
  }

  // --- Lebenszyklus ------------------------------------------------------------------------

  attach(): void {
    this.#offAdapter = this.#deps.adapter.subscribe(() => {
      this.#syncModel();
    });
    this.#applyViewOptions();
    this.#syncModel();
  }

  detach(): void {
    this.#offAdapter?.();
    this.#offState?.();
    this.#offAdapter = null;
    this.#offState = null;
    this.#endLod(false);
    this.cancel();
  }

  get pageId(): EntityId | null {
    return this.#pageId;
  }

  get tool(): ToolKind {
    return this.#tool;
  }

  get selection(): ReadonlySet<EntityId> {
    return this.#selected;
  }

  get ready(): boolean {
    return this.#ready;
  }

  onReadyChange(listener: () => void): Unsubscribe {
    this.#readyListeners.add(listener);
    return () => {
      this.#readyListeners.delete(listener);
    };
  }

  getStatus = (): EditorStatus => this.#status;

  subscribeStatus = (listener: () => void): Unsubscribe => {
    this.#statusListeners.add(listener);
    return () => {
      this.#statusListeners.delete(listener);
    };
  };

  // --- Ansicht -----------------------------------------------------------------------------

  setViewport(width: number, height: number, devicePixelRatio: number): void {
    this.#viewport = { width, height, devicePixelRatio };
    this.#deps.renderer.setViewport(this.#viewport);
    if (this.#fitMode) this.#deps.renderer.zoomToFit();
    this.#touchStatus();
  }

  zoomToFit(): void {
    this.#fitMode = true;
    this.#deps.renderer.zoomToFit();
    this.#touchStatus();
  }

  zoomStep(direction: 1 | -1): void {
    const { width, height } = this.#viewport;
    this.#zoom({ x: width / 2, y: height / 2 }, wheelFactor(direction));
  }

  toggleGrid(): void {
    this.#gridVisible = !this.#gridVisible;
    this.#applyViewOptions();
    this.#touchStatus();
  }

  toggleSnap(): void {
    this.#snapEnabled = !this.#snapEnabled;
    this.#applyViewOptions();
    this.#touchStatus();
  }

  get gridVisible(): boolean {
    return this.#gridVisible;
  }

  get snapEnabled(): boolean {
    return this.#snapEnabled;
  }

  /** Zeichnet neu, z. B. nach Sprachwechsel oder geändertem Projektnamen. */
  refresh(): void {
    this.#rebuildDisplay();
  }

  // --- Werkzeug und Seite ------------------------------------------------------------------

  setTool(tool: ToolKind): void {
    this.cancel();
    this.#tool = tool;
    this.#pushOverlay();
    this.#touchStatus();
  }

  setPage(pageId: EntityId | null): void {
    if (pageId === this.#pageId) return;
    this.cancel();
    this.#pageId = pageId;
    this.#selected = new Set();
    this.#hover = null;
    this.#rebuildDisplay();
    this.zoomToFit();
    this.#pushOverlay();
  }

  /** Bricht Werkzeug, Ziehen und offene Transaktion ab (Esc, Flush, Seitenwechsel). */
  cancel(): void {
    const interaction = this.#interaction;
    if (interaction.type === 'move' && interaction.tx.isOpen) interaction.tx.rollback();
    this.#interaction = { type: 'idle' };
    this.#points = [];
    this.#box = null;
    this.#pushOverlay();
    this.#touchStatus();
  }

  // --- Befehle -----------------------------------------------------------------------------

  undo(): void {
    this.cancel();
    const result = this.#deps.adapter.editor?.undo();
    if (result !== undefined && !result.ok) this.#deps.callbacks.onError(result.error);
  }

  redo(): void {
    this.cancel();
    const result = this.#deps.adapter.editor?.redo();
    if (result !== undefined && !result.ok) this.#deps.callbacks.onError(result.error);
  }

  deleteSelection(): void {
    if (this.#selected.size === 0) return;
    this.run(deleteObjects([...this.#selected]));
  }

  selectAll(): void {
    const state = this.#state();
    const queries = this.#deps.adapter.queries;
    if (state === null || queries === null || this.#pageId === null) return;
    const ids = queries.selectInBox(
      this.#pageId,
      { minX: -1e9, minY: -1e9, maxX: 1e9, maxY: 1e9 },
      'intersect',
    );
    this.#selected = new Set(ids);
    this.#pushOverlay();
    this.#touchStatus();
  }

  clearSelection(): void {
    if (this.#selected.size === 0) return;
    this.#selected = new Set();
    this.#pushOverlay();
    this.#touchStatus();
  }

  /** Führt einen Command aus und meldet Fehler an die Oberfläche. */
  run(command: Command): EcadResult<unknown> {
    const result = this.#deps.adapter.execute(command);
    if (!result.ok) this.#deps.callbacks.onError(result.error);
    return result;
  }

  // --- Eingabe -----------------------------------------------------------------------------

  pointerDown(event: { x: number; y: number; button: number; shift: boolean }): void {
    if (this.#promptOpen) return;
    const camera = this.#deps.renderer;
    const px = { x: event.x, y: event.y };
    if (event.button === 1 || (event.button === 0 && this.#spaceDown)) {
      this.#interaction = { type: 'pan', lastX: px.x, lastY: px.y };
      return;
    }
    if (event.button !== 0 || this.#pageId === null) return;
    const page = camera.screenToPage(px);
    if (this.#tool === 'select') {
      const hit = this.#hitAt(page);
      if (event.shift) {
        if (hit !== null) {
          this.#toggle(hit);
        } else {
          this.#interaction = { type: 'box', startPx: px, startPage: page, shift: true };
        }
        return;
      }
      if (hit !== null) {
        if (!this.#selected.has(hit)) this.#selected = new Set([hit]);
        this.#interaction = {
          type: 'press',
          startPx: px,
          startPage: page,
          hitId: hit,
          shift: false,
        };
        this.#pushOverlay();
        this.#touchStatus();
      } else {
        this.#interaction = { type: 'box', startPx: px, startPage: page, shift: false };
      }
      return;
    }
    void this.#toolClick(this.#tool, this.#snap(page).point);
  }

  pointerMove(event: { x: number; y: number }): void {
    const px = { x: event.x, y: event.y };
    const interaction = this.#interaction;
    if (interaction.type === 'pan') {
      this.#fitMode = false;
      this.#beginLod();
      const r = this.#deps.renderer;
      r.setCamera(panBy(r.getCamera(), px.x - interaction.lastX, px.y - interaction.lastY));
      interaction.lastX = px.x;
      interaction.lastY = px.y;
      this.#touchStatus();
      return;
    }
    const page = this.#deps.renderer.screenToPage(px);
    this.#cursor = px;
    const snapped = this.#snap(page);
    this.#cursorPage = snapped.point;
    this.#snapMarker =
      this.#tool !== 'select' || interaction.type === 'move'
        ? snapped.kind === null
          ? null
          : { point: snapped.point, kind: snapped.kind }
        : null;
    if (interaction.type === 'press') {
      if (
        Math.hypot(px.x - interaction.startPx.x, px.y - interaction.startPx.y) >= DragThresholdPx
      ) {
        this.#beginMove(interaction.startPage);
      }
    } else if (interaction.type === 'box') {
      const start = interaction.startPage;
      const box: Box = {
        minX: Math.min(start.x, page.x),
        minY: Math.min(start.y, page.y),
        maxX: Math.max(start.x, page.x),
        maxY: Math.max(start.y, page.y),
      };
      this.#box = { box, mode: page.x >= start.x ? 'inside' : 'intersect' };
    }
    if (this.#interaction.type === 'move') this.#continueMove(snapped.point);
    if (this.#tool === 'select' && this.#interaction.type === 'idle') {
      this.#hover = this.#hitAt(page);
    } else if (this.#interaction.type !== 'idle') {
      this.#hover = null;
    }
    this.#pushOverlay();
    this.#touchStatus();
  }

  pointerUp(event: { x: number; y: number; button: number }): void {
    const interaction = this.#interaction;
    if (interaction.type === 'pan') {
      this.#interaction = { type: 'idle' };
      return;
    }
    if (event.button !== 0) return;
    if (interaction.type === 'move') {
      this.#finishMove();
    } else if (interaction.type === 'press') {
      // Klick ohne Ziehen auf ein Objekt einer Mehrfachauswahl: nur dieses auswählen.
      if (this.#selected.size > 1 && interaction.hitId !== null) {
        this.#selected = new Set([interaction.hitId]);
      }
      this.#interaction = { type: 'idle' };
    } else if (interaction.type === 'box') {
      this.#finishBox(interaction, { x: event.x, y: event.y });
    }
    this.#pushOverlay();
    this.#touchStatus();
  }

  doubleClick(): void {
    if (this.#tool === 'polyline') this.#finishPolyline();
  }

  wheel(event: { x: number; y: number; deltaY: number }): void {
    if (event.deltaY === 0) return;
    const steps = Math.max(-3, Math.min(3, -event.deltaY / 100));
    this.#zoom({ x: event.x, y: event.y }, wheelFactor(steps));
  }

  pointerLeave(): void {
    this.#cursor = null;
    this.#cursorPage = null;
    this.#snapMarker = null;
    this.#hover = null;
    this.#pushOverlay();
    this.#touchStatus();
  }

  /** Tastatur. Rückgabe `true` = Ereignis verbraucht (preventDefault). */
  keyDown(event: { key: string; shift: boolean; ctrl: boolean }): boolean {
    if (this.#promptOpen) return false;
    switch (event.key) {
      case 'Escape':
        if (this.#interaction.type !== 'idle' || this.#points.length > 0) this.cancel();
        else if (this.#selected.size > 0) this.clearSelection();
        else if (this.#tool !== 'select') this.setTool('select');
        return true;
      case 'Enter':
        if (this.#tool === 'polyline') {
          this.#finishPolyline();
          return true;
        }
        return false;
      case ' ':
        this.#spaceDown = true;
        return true;
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown':
        return this.#nudge(event.key, event.shift);
      default:
        return false;
    }
  }

  keyUp(event: { key: string }): void {
    if (event.key === ' ') this.#spaceDown = false;
  }

  // --- intern: Modell und Anzeige ---------------------------------------------------------

  #state(): DocumentState | null {
    return this.#deps.adapter.state;
  }

  #syncModel(): void {
    const adapter = this.#deps.adapter;
    if (adapter.generation === this.#generation) {
      this.#touchStatus();
      return;
    }
    this.#generation = adapter.generation;
    this.#offState?.();
    this.#offState = null;
    this.cancel();
    const state = adapter.state;
    const editor = adapter.editor;
    if (state === null || editor === null) {
      this.#pageId = null;
      this.#selected = new Set();
      this.#rebuildDisplay();
      this.#setReady(false);
      this.#touchStatus();
      return;
    }
    this.#offState = editor.onStateChanged((event) => {
      this.#onStateChanged(event.state, event.delta, event.origin);
    });
    const pages = getOrderedPages(state);
    const keep = this.#pageId !== null && state.pages.has(this.#pageId);
    this.#pageId = keep ? this.#pageId : (pages[0]?.id ?? null);
    this.#selected = new Set();
    this.#rebuildDisplay();
    this.zoomToFit();
    this.#touchStatus();
  }

  #onStateChanged(
    state: DocumentState,
    delta: { readonly changes: readonly EntityChange[] },
    origin: string,
  ): void {
    const pageId = this.#pageId;
    if (origin === 'reset' || pageId === null) {
      this.#rebuildDisplay();
      return;
    }
    if (!state.pages.has(pageId)) {
      // Aktuelle Seite wurde gelöscht (auch per Undo einer Neuanlage).
      const next = getOrderedPages(state)[0]?.id ?? null;
      this.#pageId = null;
      this.setPage(next);
      return;
    }
    let rebuild = false;
    const changed: EntityId[] = [];
    const removed: EntityId[] = [];
    for (const change of delta.changes) {
      if (change.kind !== 'pageObject') {
        rebuild = true;
        continue;
      }
      const before = change.before;
      const after = change.after;
      const onPage = (after ?? before)?.pageId === pageId;
      if (!onPage) continue;
      if (before !== null && after !== null) {
        if (before.layerId !== after.layerId || before.z !== after.z) rebuild = true;
        else changed.push(change.id);
      } else if (after === null) {
        removed.push(change.id);
      } else {
        rebuild = true;
      }
    }
    // Auswahl bereinigen
    if (removed.length > 0 || rebuild) {
      const kept = new Set<EntityId>();
      for (const id of this.#selected) if (state.pageObjects.has(id)) kept.add(id);
      if (kept.size !== this.#selected.size) this.#selected = kept;
      if (this.#hover !== null && !state.pageObjects.has(this.#hover)) this.#hover = null;
    }
    if (rebuild) {
      this.#rebuildDisplay();
    } else if (changed.length > 0 || removed.length > 0) {
      const context = this.#deps.getContext();
      const items: DisplayItem[] = [];
      for (const id of changed) {
        const object = state.pageObjects.get(id);
        if (object === undefined) continue;
        items.push(
          ...buildObjectItems(object, {
            layers: state.layers,
            metrics: approximateTextMetrics,
            language: context.language,
          }),
        );
      }
      this.#endLod(true);
      this.#deps.renderer.updateItems(items, removed);
    }
    this.#pushOverlay();
    this.#touchStatus();
  }

  #rebuildDisplay(): void {
    const renderer = this.#deps.renderer;
    const state = this.#state();
    const context = this.#deps.getContext();
    if (state === null || this.#pageId === null || context.projectInfo === null) {
      const empty: PageDisplayList = { pageId: '', sheetWidth: 0, sheetHeight: 0, items: [] };
      this.#endLod(false);
      this.#fullList = null;
      this.#lightList = undefined;
      renderer.setDisplayList(empty);
      this.#setReady(false);
      return;
    }
    const list = buildPageDisplayList(this.#pageId, {
      state,
      projectInfo: context.projectInfo,
      translate: context.translate,
      language: context.language,
      purpose: 'screen',
    });
    this.#endLod(false);
    this.#fullList = list;
    this.#lightList = undefined;
    renderer.setLayers([...state.layers.values()]);
    renderer.setDisplayList(list);
    if (this.#fitMode) renderer.zoomToFit();
    this.#applyViewOptions();
    this.#setReady(true);
  }

  #setReady(value: boolean): void {
    if (this.#ready === value) return;
    this.#ready = value;
    for (const listener of [...this.#readyListeners]) listener();
  }

  #gridSize(): number {
    const state = this.#state();
    if (state === null) return 400;
    const page = this.#pageId === null ? undefined : state.pages.get(this.#pageId);
    return page?.gridSize ?? state.settings.gridSize;
  }

  #applyViewOptions(): void {
    const options: ViewOptions = {
      gridVisible: this.#gridVisible,
      snapEnabled: this.#snapEnabled,
      snapRadiusPx: SnapRadiusPx,
    };
    this.#deps.renderer.setViewOptions(options, this.#gridSize());
  }

  #pushOverlay(): void {
    const preview =
      this.#tool !== 'select' && this.#cursorPage !== null && this.#points.length > 0
        ? previewCommands(
            this.#tool,
            this.#pageId ?? '',
            this.#points,
            { x: Math.round(this.#cursorPage.x), y: Math.round(this.#cursorPage.y) },
            { textHeight: this.#state()?.settings.defaultTextHeight ?? 350 },
          )
        : [];
    this.#deps.renderer.setOverlay({
      selectedIds: this.#selected,
      hoverId: this.#hover,
      preview,
      selectionBox: this.#box,
      snapMarker: this.#snapMarker,
    });
  }

  // --- intern: Kamera ----------------------------------------------------------------------

  /**
   * Während einer Zoom-/Pan-Geste werden Texte vereinfacht (Balken) gezeichnet, damit auch Seiten mit
   * sehr vielen verschiedenen Textgrößen flüssig bleiben. 150 ms nach der letzten Eingabe folgt das
   * volle Bild.
   */
  #beginLod(): void {
    const full = this.#fullList;
    if (full === null) return;
    if (this.#lightList === undefined) this.#lightList = buildInteractionList(full);
    if (full.items.length < LodMinItems) return;
    if (!this.#lodActive) {
      this.#lodActive = true;
      // Halbe Auflösung (Software-Rasterung ist pixelgebunden) und Texte als Balken.
      const vp = this.#viewport;
      this.#deps.renderer.setViewport({ ...vp, devicePixelRatio: vp.devicePixelRatio / 2 });
      if (this.#lightList !== null) this.#deps.renderer.setDisplayList(this.#lightList);
    }
    if (this.#lodTimer !== null) clearTimeout(this.#lodTimer);
    this.#lodTimer = setTimeout(() => {
      this.#lodTimer = null;
      this.#endLod(true);
    }, 150);
  }

  #endLod(restore: boolean): void {
    if (this.#lodTimer !== null) {
      clearTimeout(this.#lodTimer);
      this.#lodTimer = null;
    }
    if (!this.#lodActive) return;
    this.#lodActive = false;
    this.#deps.renderer.setViewport(this.#viewport);
    if (restore && this.#fullList !== null) {
      this.#deps.renderer.setDisplayList(this.#fullList);
      this.#deps.renderer.requestRender();
    }
  }

  #zoom(cursor: Vec2, factor: number): void {
    const r = this.#deps.renderer;
    this.#fitMode = false;
    this.#beginLod();
    r.setCamera(zoomAt(r.getCamera(), this.#viewport, cursor, factor));
    this.#touchStatus();
  }

  // --- intern: Fang und Treffer -----------------------------------------------------------

  #queries(): BoundPageQueries | null {
    return this.#deps.adapter.queries;
  }

  #toleranceFor(px: number): number {
    return px / this.#deps.renderer.getCamera().scale;
  }

  #snap(page: Vec2): { point: Point; kind: string | null } {
    const queries = this.#queries();
    if (queries === null || this.#pageId === null || !this.#snapEnabled) {
      return { point: { x: Math.round(page.x), y: Math.round(page.y) }, kind: null };
    }
    const result = queries.snap(this.#pageId, page, {
      kinds: ['endpoint', 'center', 'midpoint', 'quadrant', 'grid'],
      tolerance: this.#toleranceFor(SnapRadiusPx),
      gridSize: this.#gridSize(),
    });
    return { point: result.point, kind: result.kind };
  }

  #hitAt(page: Vec2): EntityId | null {
    const queries = this.#queries();
    if (queries === null || this.#pageId === null) return null;
    return (
      queries.hitTest(this.#pageId, page, this.#toleranceFor(HitTolerancePx))[0]?.objectId ?? null
    );
  }

  #toggle(id: EntityId): void {
    const next = new Set(this.#selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.#selected = next;
    this.#pushOverlay();
    this.#touchStatus();
  }

  // --- intern: Zeichenwerkzeuge -----------------------------------------------------------

  async #toolClick(tool: DrawingToolKind, point: Point): Promise<void> {
    const last = this.#points.at(-1);
    if (tool === 'polyline' && last?.x === point.x && last.y === point.y) return;
    const needed = requiredPoints(tool);
    const points = [...this.#points, point];
    if (tool === 'text') {
      this.#promptOpen = true;
      let content: string | null;
      try {
        content = await this.#deps.callbacks.promptText();
      } finally {
        this.#promptOpen = false;
      }
      if (content === null || content.trim().length === 0) return;
      this.#commitObject(tool, [point], content);
      return;
    }
    if (needed !== null && points.length >= needed) {
      const object = this.#build(tool, points);
      if (object === null) return; // z. B. Nullradius: weiter auf gültigen Punkt warten
      this.#commitObject(tool, points);
      return;
    }
    this.#points = points;
    this.#pushOverlay();
    this.#touchStatus();
  }

  #build(tool: DrawingToolKind, points: readonly Point[], content?: string) {
    const state = this.#state();
    return buildObject(tool, this.#pageId ?? '', points, {
      textHeight: state?.settings.defaultTextHeight ?? 350,
      ...(content === undefined ? {} : { content }),
    });
  }

  #commitObject(tool: DrawingToolKind, points: readonly Point[], content?: string): void {
    const object = this.#build(tool, points, content);
    this.#points = [];
    if (object !== null) this.run(createObjects([object]));
    this.#pushOverlay();
    this.#touchStatus();
  }

  #finishPolyline(): void {
    const points = this.#points;
    this.#commitObject('polyline', points);
  }

  // --- intern: Auswahl, Ziehen, Pfeiltasten ------------------------------------------------

  #finishBox(interaction: Extract<Interaction, { type: 'box' }>, px: Vec2): void {
    this.#interaction = { type: 'idle' };
    this.#box = null;
    const queries = this.#queries();
    const moved = Math.hypot(px.x - interaction.startPx.x, px.y - interaction.startPx.y);
    if (moved < DragThresholdPx || queries === null || this.#pageId === null) {
      if (!interaction.shift) this.#selected = new Set();
      return;
    }
    const end = this.#deps.renderer.screenToPage(px);
    const start = interaction.startPage;
    const box: Box = {
      minX: Math.min(start.x, end.x),
      minY: Math.min(start.y, end.y),
      maxX: Math.max(start.x, end.x),
      maxY: Math.max(start.y, end.y),
    };
    const mode = end.x >= start.x ? 'inside' : 'intersect';
    const ids = queries.selectInBox(this.#pageId, box, mode);
    const next = interaction.shift ? new Set(this.#selected) : new Set<EntityId>();
    for (const id of ids) next.add(id);
    this.#selected = next;
  }

  #beginMove(startPage: Vec2): void {
    if (this.#selected.size === 0) return;
    const tx = this.#deps.adapter.beginTransaction('commands.moveObjects');
    if (!tx.ok) {
      this.#deps.callbacks.onError(tx.error);
      this.#interaction = { type: 'idle' };
      return;
    }
    this.#interaction = {
      type: 'move',
      tx: tx.value,
      ids: [...this.#selected],
      startPage,
      applied: { x: 0, y: 0 },
    };
  }

  #continueMove(snappedCursor: Vec2): void {
    const interaction = this.#interaction;
    if (interaction.type !== 'move') return;
    const raw = this.#deps.renderer.screenToPage(this.#cursor ?? snappedCursor);
    let dx = raw.x - interaction.startPage.x;
    let dy = raw.y - interaction.startPage.y;
    if (this.#snapEnabled) {
      const grid = this.#gridSize();
      dx = Math.round(dx / grid) * grid;
      dy = Math.round(dy / grid) * grid;
    } else {
      dx = Math.round(dx);
      dy = Math.round(dy);
    }
    const stepX = dx - interaction.applied.x;
    const stepY = dy - interaction.applied.y;
    if (stepX === 0 && stepY === 0) return;
    const result = interaction.tx.execute(moveObjects(interaction.ids, stepX, stepY));
    if (!result.ok) {
      interaction.tx.rollback();
      this.#interaction = { type: 'idle' };
      this.#deps.callbacks.onError(result.error);
      return;
    }
    interaction.applied = { x: dx, y: dy };
  }

  #finishMove(): void {
    const interaction = this.#interaction;
    this.#interaction = { type: 'idle' };
    if (interaction.type !== 'move' || !interaction.tx.isOpen) return;
    if (interaction.applied.x === 0 && interaction.applied.y === 0) {
      interaction.tx.rollback();
      return;
    }
    const result = interaction.tx.commit();
    if (!result.ok) this.#deps.callbacks.onError(result.error);
  }

  #nudge(key: string, shift: boolean): boolean {
    if (this.#selected.size === 0 || this.#interaction.type !== 'idle') return false;
    const step = (this.#snapEnabled ? this.#gridSize() : 100) * (shift ? 5 : 1);
    const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
    const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
    this.run(moveObjects([...this.#selected], dx, dy, 'arrow-move'));
    return true;
  }

  // --- intern: Status ----------------------------------------------------------------------

  #computeStatus(): EditorStatus {
    const state = this.#deps.adapter.state;
    const camera = this.#deps.renderer.getCamera();
    return {
      pageId: this.#pageId,
      tool: this.#tool,
      cursor: this.#cursorPage,
      zoomPercent: Math.round((camera.scale / ScaleAt100Percent) * 100),
      objectCount:
        state === null || this.#pageId === null ? 0 : state.getPageObjectIds(this.#pageId).length,
      selectionCount: this.#selected.size,
      gridVisible: this.#gridVisible,
      snapEnabled: this.#snapEnabled,
      toolPoints: this.#points.length,
    };
  }

  /** Status gebündelt je Animationsframe veröffentlichen (Mausbewegung belastet React nicht). */
  #touchStatus(): void {
    if (this.#statusScheduled) return;
    this.#statusScheduled = true;
    const request = this.#deps.requestFrame ?? ((cb) => requestAnimationFrame(cb));
    request(() => {
      this.#statusScheduled = false;
      const next = this.#computeStatus();
      const prev = this.#status;
      const same =
        prev.pageId === next.pageId &&
        prev.tool === next.tool &&
        prev.cursor?.x === next.cursor?.x &&
        prev.cursor?.y === next.cursor?.y &&
        prev.zoomPercent === next.zoomPercent &&
        prev.objectCount === next.objectCount &&
        prev.selectionCount === next.selectionCount &&
        prev.gridVisible === next.gridVisible &&
        prev.snapEnabled === next.snapEnabled &&
        prev.toolPoints === next.toolPoints;
      if (same) return;
      this.#status = next;
      for (const listener of [...this.#statusListeners]) listener();
    });
  }
}
