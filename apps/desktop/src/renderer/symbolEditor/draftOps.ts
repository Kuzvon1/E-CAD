import {
  ContactCircuitRules,
  SymbolDefaults,
  angleOfPoint,
  resolvePotentialPaths,
} from '@ecad/core';
import type {
  Box,
  ConnectionDirection,
  ContactKind,
  EcadError,
  Point,
  SymbolDefinition,
  SymbolElementRef,
  SymbolGraphic,
  SymbolTextSlot,
  SymbolTextSource,
} from '@ecad/core';
import { elementBox, setPerPathContactKinds, snapToGrid } from '@ecad/symbols';

/** Reine Hilfen der Symbol-Editor-Oberfläche (ohne React), unit-getestet. */

export type DraftTool =
  | 'select'
  | 'line'
  | 'polyline'
  | 'rectangle'
  | 'circle'
  | 'arc'
  | 'text'
  | 'connection'
  | 'textSlot';

export const DraftTools: readonly DraftTool[] = [
  'select',
  'line',
  'polyline',
  'rectangle',
  'circle',
  'arc',
  'text',
  'connection',
  'textSlot',
];

const Directions: readonly ConnectionDirection[] = ['up', 'right', 'down', 'left'];

/** Nächste Anschlussrichtung (Leertaste beim Werkzeug „Anschlusspunkt“). */
export function nextDirection(direction: ConnectionDirection): ConnectionDirection {
  const index = Directions.indexOf(direction);
  return Directions[(index + 1) % Directions.length] ?? 'up';
}

const solid = { width: null, lineType: null } as const;

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function makeLine(start: Point, end: Point): SymbolGraphic | null {
  if (start.x === end.x && start.y === end.y) return null;
  return { kind: 'line', start, end, stroke: solid };
}

export function makePolyline(points: readonly Point[], closed: boolean): SymbolGraphic | null {
  if (points.length < 2) return null;
  return { kind: 'polyline', points: [...points], closed, filled: false, stroke: solid };
}

export function makeRectangle(a: Point, b: Point): SymbolGraphic | null {
  const width = Math.abs(a.x - b.x);
  const height = Math.abs(a.y - b.y);
  if (width === 0 || height === 0) return null;
  return {
    kind: 'rectangle',
    origin: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
    width,
    height,
    filled: false,
    stroke: solid,
  };
}

export function makeCircle(center: Point, onCircle: Point): SymbolGraphic | null {
  const radius = Math.round(dist(center, onCircle));
  if (radius < 1) return null;
  return { kind: 'circle', center, radius, filled: false, stroke: solid };
}

function normalize(mdeg: number): number {
  return ((Math.round(mdeg) % 360_000) + 360_000) % 360_000;
}

/** Bogen aus Mittelpunkt, Startpunkt (Radius und Startwinkel) und Endpunkt (Winkel, mathematisch positiv). */
export function makeArc(center: Point, start: Point, end: Point): SymbolGraphic | null {
  const radius = Math.round(dist(center, start));
  if (radius < 1) return null;
  const startAngle = normalize(angleOfPoint(center, start));
  const sweepAngle = normalize(angleOfPoint(center, end) - startAngle);
  if (sweepAngle === 0) return null;
  return { kind: 'arc', center, radius, startAngle, sweepAngle, stroke: solid };
}

export function makeText(position: Point, content: string, height: number): SymbolGraphic | null {
  if (content.trim() === '') return null;
  return {
    kind: 'text',
    position,
    content,
    height,
    rotation: 0,
    hAlign: 'left',
    vAlign: 'bottom',
    keepUpright: true,
  };
}

export const SlotSources: readonly SymbolTextSource[] = [
  'device.designation',
  'device.description',
  'crossReference',
];

function slotBaseKey(source: SymbolTextSource): string {
  if (source === 'device.designation') return 'designation';
  if (source === 'device.description') return 'description';
  if (source === 'crossReference') return 'crossReference';
  const name = source.slice('device.property.'.length).replace(/[^A-Za-z0-9]/g, '');
  return `prop${name.charAt(0).toUpperCase()}${name.slice(1)}`.slice(0, 28);
}

/** Freier Schlüssel eines Textplatzhalters (`designation`, `designation2`, …). */
export function freeSlotKey(def: SymbolDefinition, source: SymbolTextSource): string {
  const base = slotBaseKey(source);
  const used = new Set(def.textSlots.map((s) => s.key));
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}${String(i)}`)) return `${base}${String(i)}`;
}

export function makeTextSlot(
  def: SymbolDefinition,
  source: SymbolTextSource,
  position: Point,
  height: number = SymbolDefaults.deviceTextHeight,
): SymbolTextSlot {
  return {
    key: freeSlotKey(def, source),
    source,
    position,
    height,
    rotation: 0,
    hAlign: 'left',
    vAlign: 'bottom',
    keepUpright: true,
  };
}

export function allRefs(def: SymbolDefinition): SymbolElementRef[] {
  return [
    ...def.graphics.map((_, index): SymbolElementRef => ({ type: 'graphic', index })),
    ...def.connections.map((_, index): SymbolElementRef => ({ type: 'connection', index })),
    ...def.textSlots.map((_, index): SymbolElementRef => ({ type: 'textSlot', index })),
  ];
}

/**
 * Drehpunkt für Drehen/Spiegeln: ganzes Symbol → Ursprung, sonst Mitte der Auswahl auf dem
 * Anschlussraster (damit Anschlüsse auf dem Raster bleiben).
 */
export function selectionPivot(
  def: SymbolDefinition,
  refs: readonly SymbolElementRef[],
  grid: number,
): Point {
  if (refs.length === 0 || refs.length === allRefs(def).length) return { x: 0, y: 0 };
  let box: Box | null = null;
  for (const ref of refs) {
    const b = elementBox(def, ref);
    if (b === undefined) continue;
    box =
      box === null
        ? b
        : {
            minX: Math.min(box.minX, b.minX),
            minY: Math.min(box.minY, b.minY),
            maxX: Math.max(box.maxX, b.maxX),
            maxY: Math.max(box.maxY, b.maxY),
          };
  }
  if (box === null) return { x: 0, y: 0 };
  return snapToGrid({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }, grid);
}

export function sameRef(a: SymbolElementRef, b: SymbolElementRef): boolean {
  return a.type === b.type && a.index === b.index;
}

/** Schlüssel einer Kopie, der in `taken` noch nicht vorkommt. */
export function uniqueKey(base: string, taken: ReadonlySet<string>): string {
  const root = base.slice(0, 56);
  if (!taken.has(root)) return root;
  for (let i = 2; ; i++) {
    const candidate = `${root}${String(i)}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Entwurf als Kopie eines Bibliothekssymbols: neuer Schlüssel, Name mit Zusatz, Revision 1. */
export function copyOfLibrarySymbol(
  def: SymbolDefinition,
  taken: ReadonlySet<string>,
  suffix: { readonly de: string; readonly en: string },
): SymbolDefinition {
  return {
    ...def,
    key: uniqueKey(`${def.key}-copy`, taken),
    revision: 1,
    name: { de: `${def.name.de} ${suffix.de}`, en: `${def.name.en} ${suffix.en}` },
  };
}

/** Kontaktart setzen (`null` = Standard der Funktionstabelle, Feld entfällt). */
export function withContactKind(def: SymbolDefinition, kind: ContactKind | null): SymbolDefinition {
  const { contactKind: _removed, ...rest } = def;
  return kind === null ? rest : { ...rest, contactKind: kind };
}

/** Auswahlwert „je Durchgang verschieden“ (`pathContactKinds`, ADR 0090). */
export const PerPath = 'perPath';

/** Auswahl in „Kontaktart“ übernehmen; leer = Standard der Funktion. */
export function chooseContactKind(def: SymbolDefinition, choice: string): SymbolDefinition {
  if (choice === PerPath) return setPerPathContactKinds(def, true);
  return withContactKind(
    setPerPathContactKinds(def, false),
    choice === '' ? null : (choice as ContactKind),
  );
}

/** Kann das Symbol je Durchgang eine eigene Kontaktart haben? Nur Schaltglieder mit mindestens einem Durchgang. */
export function canChoosePerPath(def: SymbolDefinition): boolean {
  return (
    def.pathContactKinds !== undefined ||
    (ContactCircuitRules[def.functionKind].circuit !== null &&
      resolvePotentialPaths(def).length > 0)
  );
}

/** Durchgänge mit den Bezeichnungen ihrer Anschlüsse; leer ohne Kontaktart je Durchgang. */
export function pathContacts(
  def: SymbolDefinition,
): readonly { readonly from: string; readonly to: string; readonly kind: 'NO' | 'NC' }[] {
  const { potentialPaths = [], pathContactKinds } = def;
  if (pathContactKinds === undefined) return [];
  const name = (id: string): string => {
    const text = def.connections.find((c) => c.id === id)?.defaultName.trim() ?? '';
    return text === '' ? `#${id}` : text;
  };
  return potentialPaths.map(([a, b], i) => ({
    from: name(a),
    to: name(b),
    kind: pathContactKinds[i] ?? 'NO',
  }));
}

export function withFilled(g: SymbolGraphic, filled: boolean): SymbolGraphic {
  if (g.kind === 'rectangle' || g.kind === 'circle') return { ...g, filled };
  if (g.kind === 'polyline') return { ...g, filled: filled && g.closed, closed: g.closed };
  return g;
}

export interface Issue {
  readonly reason: string;
  readonly field: string;
}

export function issueOf(error: EcadError): Issue {
  const reason = error.params?.['reason'];
  const field = error.params?.['field'];
  return {
    reason: typeof reason === 'string' ? reason : '',
    field: typeof field === 'string' ? field : '',
  };
}

const KnownReasons = new Set([
  'tooShort',
  'tooLong',
  'outOfRange',
  'notInteger',
  'offGrid',
  'duplicateKey',
  'invalidKey',
  'reservedId',
  'noGraphics',
  'tooFewPoints',
  'tooMany',
  'fillRequiresClosed',
  'zeroSweep',
  'unknownReference',
  'invalidEnum',
]);

export function reasonKey(reason: string): string {
  return KnownReasons.has(reason) ? reason : 'other';
}

/** Zerlegt ein Prüffeld (`connections[2].position`) in Wurzel und Nummer (1-basiert). */
export function splitField(field: string): { root: string; number: number | null; rest: string } {
  const match = /^([A-Za-z]+)(?:\[(\d+)\])?(?:\.(.*))?$/.exec(field);
  if (match === null) return { root: '', number: null, rest: '' };
  return {
    root: match[1] ?? '',
    number: match[2] === undefined ? null : Number(match[2]) + 1,
    rest: match[3] ?? '',
  };
}
