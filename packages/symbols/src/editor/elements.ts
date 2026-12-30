import {
  FunctionKinds,
  RepresentationKinds,
  SymbolDefaults,
  SymbolLimits,
  ecadError,
  err,
  ok,
  type ConnectionDirection,
  type EcadResult,
  type FunctionKind,
  type LocalizedText,
  type Point,
  type RepresentationKind,
  type SymbolConnectionPoint,
  type SymbolDefinition,
  type SymbolElementRef,
  type SymbolGraphic,
  type SymbolTextSlot,
  type TextHAlign,
  type TextVAlign,
} from '@ecad/core';

/**
 * Reine Hilfsfunktionen des Symbol-Editors. Alle Funktionen liefern eine neue Definition (nie
 * Mutation) oder `INVALID_SYMBOL_LIBRARY` mit `params.reason`/`params.field`. Lokale Koordinaten in
 * 1/100 mm, Winkel in 1/1000 Grad. Die Gesamtpruefung macht `SymbolDraftEditor.apply/validate`.
 */

const FULL_CIRCLE = 360_000;

export function editorError(reason: string, field: string): EcadResult<never> {
  return err(
    ecadError(
      'INVALID_SYMBOL_LIBRARY',
      { reason, field },
      `invalid symbol draft: ${reason} (${field})`,
    ),
  );
}

export function normalizeMdeg(a: number): number {
  return ((a % FULL_CIRCLE) + FULL_CIRCLE) % FULL_CIRCLE;
}

/** Vermeidet -0 in Koordinaten (Gleichheit in Tests, JSON). */
function z(n: number): number {
  return n === 0 ? 0 : n;
}

export function onGrid(value: number, grid: number): boolean {
  return Number.isSafeInteger(value) && ((value % grid) + grid) % grid === 0;
}

/** Rundet einen Punkt auf das naechste Rasterkreuz (Raster > 0). */
export function snapToGrid(p: Point, grid: number): Point {
  return { x: z(Math.round(p.x / grid) * grid), y: z(Math.round(p.y / grid) * grid) };
}

// ---------------------------------------------------------------------------
// Neue Definition
// ---------------------------------------------------------------------------

/** Funktionen ohne Betriebsmittel: keine Standard-Textplatzhalter. */
const NoDeviceFunctions: readonly FunctionKind[] = [
  'earth',
  'protectiveEarth',
  'functionalEarth',
  'chassis',
  'shield',
  'graphic',
];

/** Leerer Entwurf mit Standard-Textplatzhaltern `designation` und `description`. */
export function newSymbolDefinition(
  functionKind: FunctionKind,
  key = 'custom.symbol',
): SymbolDefinition {
  const h = SymbolDefaults.deviceTextHeight;
  const slots: SymbolTextSlot[] = NoDeviceFunctions.includes(functionKind)
    ? []
    : [
        {
          key: 'designation',
          source: 'device.designation',
          position: { x: -300, y: -100 },
          height: h,
          rotation: 0,
          hAlign: 'right',
          vAlign: 'bottom',
          keepUpright: true,
        },
        {
          key: 'description',
          source: 'device.description',
          position: { x: -300, y: 100 },
          height: h,
          rotation: 0,
          hAlign: 'right',
          vAlign: 'top',
          keepUpright: true,
        },
      ];
  return {
    key,
    revision: 1,
    name: { de: 'Neues Symbol', en: 'New symbol' },
    description: { de: '', en: '' },
    categoryId: '',
    functionKind,
    representation: 'multiLine',
    graphics: [],
    connections: [],
    textSlots: slots,
    keywords: [],
  };
}

// ---------------------------------------------------------------------------
// Hinzufuegen / Aendern
// ---------------------------------------------------------------------------

export function addGraphic(
  def: SymbolDefinition,
  graphic: SymbolGraphic,
): EcadResult<SymbolDefinition> {
  if (def.graphics.length >= SymbolLimits.maxGraphics) return editorError('tooMany', 'graphics');
  return ok({ ...def, graphics: [...def.graphics, graphic] });
}

export function updateGraphic(
  def: SymbolDefinition,
  index: number,
  update: (g: SymbolGraphic) => SymbolGraphic,
): EcadResult<SymbolDefinition> {
  const g = def.graphics[index];
  if (g === undefined) return editorError('unknownReference', `graphics[${String(index)}]`);
  const graphics = def.graphics.slice();
  graphics[index] = update(g);
  return ok({ ...def, graphics });
}

/** Kleinste freie Anschluss-ID `c1`, `c2`, ... */
export function freeConnectionId(def: SymbolDefinition): string {
  const used = new Set(def.connections.map((c) => c.id));
  for (let i = 1; ; i++) if (!used.has(`c${String(i)}`)) return `c${String(i)}`;
}

export interface NewConnection {
  readonly position: Point;
  readonly direction: ConnectionDirection;
  readonly defaultName?: string;
  /** Nur setzen, wenn eine bestimmte ID noetig ist (z. B. Import); sonst frei vergeben. */
  readonly id?: string;
}

/** Rastet die Position auf `connectionGrid` und vergibt eine freie ID. */
export function addConnection(
  def: SymbolDefinition,
  connectionGrid: number,
  input: NewConnection,
): EcadResult<SymbolDefinition> {
  if (def.connections.length >= SymbolLimits.maxConnections)
    return editorError('tooMany', 'connections');
  const position = snapToGrid(input.position, connectionGrid);
  const id = input.id ?? freeConnectionId(def);
  if (def.connections.some((c) => c.id === id))
    return editorError('duplicateKey', 'connections.id');
  const c: SymbolConnectionPoint = {
    id,
    defaultName: input.defaultName ?? '',
    position,
    direction: input.direction,
    nameLabel: null,
  };
  return ok({ ...def, connections: [...def.connections, c] });
}

export function addTextSlot(
  def: SymbolDefinition,
  slot: SymbolTextSlot,
): EcadResult<SymbolDefinition> {
  if (def.textSlots.length >= SymbolLimits.maxTextSlots) return editorError('tooMany', 'textSlots');
  if (def.textSlots.some((t) => t.key === slot.key))
    return editorError('duplicateKey', 'textSlots.key');
  return ok({ ...def, textSlots: [...def.textSlots, slot] });
}

export interface SymbolMetadataPatch {
  readonly key?: string;
  readonly name?: LocalizedText;
  readonly description?: LocalizedText;
  readonly categoryId?: string;
  readonly functionKind?: FunctionKind;
  readonly representation?: RepresentationKind;
  readonly keywords?: readonly string[];
  readonly revision?: number;
}

export function setMetadata(
  def: SymbolDefinition,
  patch: SymbolMetadataPatch,
): EcadResult<SymbolDefinition> {
  if (patch.functionKind !== undefined && !FunctionKinds.includes(patch.functionKind))
    return editorError('invalidEnum', 'functionKind');
  if (patch.representation !== undefined && !RepresentationKinds.includes(patch.representation))
    return editorError('invalidEnum', 'representation');
  const next: SymbolDefinition = {
    ...def,
    ...(patch.key !== undefined ? { key: patch.key } : {}),
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.categoryId !== undefined ? { categoryId: patch.categoryId } : {}),
    ...(patch.functionKind !== undefined ? { functionKind: patch.functionKind } : {}),
    ...(patch.representation !== undefined ? { representation: patch.representation } : {}),
    ...(patch.keywords !== undefined ? { keywords: patch.keywords.slice() } : {}),
    ...(patch.revision !== undefined ? { revision: patch.revision } : {}),
  };
  return ok(next);
}

// ---------------------------------------------------------------------------
// Verschieben / Loeschen / Transformieren
// ---------------------------------------------------------------------------

function indexSet(refs: readonly SymbolElementRef[], type: SymbolElementRef['type']): Set<number> {
  return new Set(refs.filter((r) => r.type === type).map((r) => r.index));
}

function checkRefs(def: SymbolDefinition, refs: readonly SymbolElementRef[]): EcadResult<void> {
  for (const r of refs) {
    const len =
      r.type === 'graphic'
        ? def.graphics.length
        : r.type === 'connection'
          ? def.connections.length
          : def.textSlots.length;
    if (!Number.isInteger(r.index) || r.index < 0 || r.index >= len)
      return editorError('unknownReference', `${r.type}[${String(r.index)}]`);
  }
  return ok(undefined);
}

/** Wendet `f` auf jeden Punkt eines Elements an (Grafik: Formparameter folgen separat). */
function mapGraphicPoints(g: SymbolGraphic, f: (p: Point) => Point): SymbolGraphic {
  switch (g.kind) {
    case 'line':
      return { ...g, start: f(g.start), end: f(g.end) };
    case 'polyline':
      return { ...g, points: g.points.map(f) };
    case 'rectangle':
      return { ...g, origin: f(g.origin) };
    case 'circle':
    case 'arc':
      return { ...g, center: f(g.center) };
    case 'text':
      return { ...g, position: f(g.position) };
  }
}

/** Verschiebt Elemente; Anschluesse muessen danach auf dem Raster liegen, sonst Fehler. */
export function moveElements(
  def: SymbolDefinition,
  refs: readonly SymbolElementRef[],
  dx: number,
  dy: number,
  connectionGrid: number,
): EcadResult<SymbolDefinition> {
  if (!Number.isSafeInteger(dx) || !Number.isSafeInteger(dy))
    return editorError('notInteger', 'delta');
  const chk = checkRefs(def, refs);
  if (!chk.ok) return chk;
  const move = (p: Point): Point => ({ x: z(p.x + dx), y: z(p.y + dy) });
  const gs = indexSet(refs, 'graphic');
  const cs = indexSet(refs, 'connection');
  const ts = indexSet(refs, 'textSlot');
  for (const i of cs) {
    const c = def.connections[i];
    if (
      c !== undefined &&
      (!onGrid(c.position.x + dx, connectionGrid) || !onGrid(c.position.y + dy, connectionGrid))
    )
      return editorError('offGrid', `connections[${String(i)}].position`);
  }
  return ok({
    ...def,
    graphics: def.graphics.map((g, i) => (gs.has(i) ? mapGraphicPoints(g, move) : g)),
    connections: def.connections.map((c, i) =>
      cs.has(i) ? { ...c, position: move(c.position) } : c,
    ),
    textSlots: def.textSlots.map((t, i) => (ts.has(i) ? { ...t, position: move(t.position) } : t)),
  });
}

export function deleteElements(
  def: SymbolDefinition,
  refs: readonly SymbolElementRef[],
): EcadResult<SymbolDefinition> {
  const chk = checkRefs(def, refs);
  if (!chk.ok) return chk;
  const gs = indexSet(refs, 'graphic');
  const cs = indexSet(refs, 'connection');
  const ts = indexSet(refs, 'textSlot');
  const removed = new Set(def.connections.filter((_, i) => cs.has(i)).map((c) => c.id));
  return ok({
    ...def,
    graphics: def.graphics.filter((_, i) => !gs.has(i)),
    connections: def.connections.filter((_, i) => !cs.has(i)),
    textSlots: def.textSlots.filter((_, i) => !ts.has(i)),
    ...dropConnectivityRefs(def, removed),
  });
}

/**
 * ADR 0019: Verweise gelöschter Anschlüsse aus `bridgedConnections`/`potentialPaths` entfernen, dazu die
 * Kontaktart (`pathContactKinds`, ADR 0090) entfallener Durchgänge
 * (Gruppen mit < 2 Anschlüssen und Paare mit gelöschtem Anschluss entfallen). Ein gesetztes Feld
 * bleibt gesetzt, notfalls als leere Liste (= ausdrücklich keine Brücke/kein Durchgang).
 */
function dropConnectivityRefs(
  def: SymbolDefinition,
  removed: ReadonlySet<string>,
): Pick<SymbolDefinition, 'bridgedConnections' | 'potentialPaths' | 'pathContactKinds'> {
  if (removed.size === 0) return {};
  const keeps = ([a, b]: readonly [string, string]): boolean => !removed.has(a) && !removed.has(b);
  return {
    ...(def.bridgedConnections !== undefined
      ? {
          bridgedConnections: def.bridgedConnections
            .map((g) => g.filter((id) => !removed.has(id)))
            .filter((g) => g.length >= 2),
        }
      : {}),
    ...(def.potentialPaths !== undefined
      ? {
          potentialPaths: def.potentialPaths.filter(keeps),
        }
      : {}),
    ...(def.pathContactKinds !== undefined && def.potentialPaths !== undefined
      ? {
          pathContactKinds: def.pathContactKinds.filter((_, i) => {
            const path = def.potentialPaths?.[i];
            return path !== undefined && keeps(path);
          }),
        }
      : {}),
  };
}

/** Drehungen im Uhrzeigersinn (y nach unten) und Spiegelungen an Achsen durch den Drehpunkt. */
export type TransformOp = 'rotate90' | 'rotate180' | 'rotate270' | 'mirrorH' | 'mirrorV';

const dirRotate: Record<ConnectionDirection, ConnectionDirection> = {
  up: 'right',
  right: 'down',
  down: 'left',
  left: 'up',
};

function rotateDir(d: ConnectionDirection, quarter: number): ConnectionDirection {
  let r = d;
  for (let i = 0; i < quarter; i++) r = dirRotate[r];
  return r;
}

function mirrorDir(d: ConnectionDirection, op: 'mirrorH' | 'mirrorV'): ConnectionDirection {
  if (op === 'mirrorH') return d === 'left' ? 'right' : d === 'right' ? 'left' : d;
  return d === 'up' ? 'down' : d === 'down' ? 'up' : d;
}

const flipH = (a: TextHAlign): TextHAlign => (a === 'left' ? 'right' : a === 'right' ? 'left' : a);
const flipV = (a: TextVAlign): TextVAlign => (a === 'top' ? 'bottom' : a === 'bottom' ? 'top' : a);

/**
 * Transformiert Elemente um `pivot` (ganzzahlig). Anschluesse muessen danach auf dem Raster liegen,
 * sonst Fehler (Pivot dann passend waehlen). Texte bleiben ungespiegelt; Anker und Ausrichtung folgen.
 */
export function transformElements(
  def: SymbolDefinition,
  refs: readonly SymbolElementRef[],
  pivot: Point,
  op: TransformOp,
  connectionGrid: number,
): EcadResult<SymbolDefinition> {
  if (!Number.isSafeInteger(pivot.x) || !Number.isSafeInteger(pivot.y))
    return editorError('notInteger', 'pivot');
  const chk = checkRefs(def, refs);
  if (!chk.ok) return chk;
  const quarter = op === 'rotate90' ? 1 : op === 'rotate180' ? 2 : op === 'rotate270' ? 3 : 0;
  const vec = (x: number, y: number): Point => {
    switch (op) {
      case 'rotate90':
        return { x: z(-y), y: z(x) };
      case 'rotate180':
        return { x: z(-x), y: z(-y) };
      case 'rotate270':
        return { x: z(y), y: z(-x) };
      case 'mirrorH':
        return { x: z(-x), y: y };
      case 'mirrorV':
        return { x: x, y: z(-y) };
    }
  };
  const tp = (p: Point): Point => {
    const v = vec(p.x - pivot.x, p.y - pivot.y);
    return { x: z(pivot.x + v.x), y: z(pivot.y + v.y) };
  };
  const rotAdd = (rotation: number): number =>
    normalizeMdeg(op === 'mirrorH' || op === 'mirrorV' ? rotation : rotation + quarter * 90_000);
  const hAl = (a: TextHAlign): TextHAlign => (op === 'mirrorH' ? flipH(a) : a);
  const vAl = (a: TextVAlign): TextVAlign => (op === 'mirrorV' ? flipV(a) : a);

  const trGraphic = (g: SymbolGraphic): SymbolGraphic => {
    switch (g.kind) {
      case 'line':
        return { ...g, start: tp(g.start), end: tp(g.end) };
      case 'polyline':
        return { ...g, points: g.points.map(tp) };
      case 'rectangle': {
        const a = tp(g.origin);
        const b = tp({ x: g.origin.x + g.width, y: g.origin.y + g.height });
        return {
          ...g,
          origin: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
          width: Math.abs(b.x - a.x),
          height: Math.abs(b.y - a.y),
        };
      }
      case 'circle':
        return { ...g, center: tp(g.center) };
      case 'arc': {
        const start =
          op === 'mirrorH'
            ? 180_000 - g.startAngle - g.sweepAngle
            : op === 'mirrorV'
              ? -g.startAngle - g.sweepAngle
              : g.startAngle + quarter * 90_000;
        return { ...g, center: tp(g.center), startAngle: normalizeMdeg(start) };
      }
      case 'text':
        return {
          ...g,
          position: tp(g.position),
          rotation: rotAdd(g.rotation),
          hAlign: hAl(g.hAlign),
          vAlign: vAl(g.vAlign),
        };
    }
  };

  const gs = indexSet(refs, 'graphic');
  const cs = indexSet(refs, 'connection');
  const ts = indexSet(refs, 'textSlot');
  const connections: SymbolConnectionPoint[] = [];
  for (const [i, c] of def.connections.entries()) {
    if (!cs.has(i)) {
      connections.push(c);
      continue;
    }
    const position = tp(c.position);
    if (!onGrid(position.x, connectionGrid) || !onGrid(position.y, connectionGrid))
      return editorError('offGrid', `connections[${String(i)}].position`);
    connections.push({
      ...c,
      position,
      direction:
        quarter > 0
          ? rotateDir(c.direction, quarter)
          : mirrorDir(c.direction, op as 'mirrorH' | 'mirrorV'),
      nameLabel:
        c.nameLabel === null
          ? null
          : {
              offset: vec(c.nameLabel.offset.x, c.nameLabel.offset.y),
              hAlign: hAl(c.nameLabel.hAlign),
              vAlign: vAl(c.nameLabel.vAlign),
            },
    });
  }
  return ok({
    ...def,
    graphics: def.graphics.map((g, i) => (gs.has(i) ? trGraphic(g) : g)),
    connections,
    textSlots: def.textSlots.map((t, i) =>
      ts.has(i)
        ? {
            ...t,
            position: tp(t.position),
            rotation: rotAdd(t.rotation),
            hAlign: hAl(t.hAlign),
            vAlign: vAl(t.vAlign),
          }
        : t,
    ),
  });
}
