import type { EntityId } from '../contracts/document';
import type {
  ProjectSymbol,
  SymbolDefinition,
  SymbolGraphic,
  SymbolStroke,
} from '../contracts/symbol';

/**
 * Kleine eigene Testsymbole (unabhängig von packages/symbols, keine Normsymbole). Bewusst unsymmetrisch,
 * damit alle 8 Lagen unterscheidbar sind. Anschlussraster 4 mm, Ursprung = oberer Anschluss.
 */

export const TestLibraryId = 'ecad.test';
export const TestLibraryVersion = '1.0.0';
export const TestConnectionGrid = 400;

const S: SymbolStroke = { width: null, lineType: null };
const SW: SymbolStroke = { width: 35, lineType: null };
const DASH: SymbolStroke = { width: null, lineType: 'dashed' };

const line = (x1: number, y1: number, x2: number, y2: number, stroke = S): SymbolGraphic => ({
  kind: 'line',
  start: { x: x1, y: y1 },
  end: { x: x2, y: y2 },
  stroke,
});

function def(
  partial: Pick<SymbolDefinition, 'key' | 'functionKind' | 'graphics' | 'connections'> &
    Partial<SymbolDefinition>,
  name: string,
): SymbolDefinition {
  return {
    revision: 1,
    name: { de: name, en: name },
    description: { de: '', en: '' },
    categoryId: 'test',
    representation: 'multiLine',
    textSlots: [],
    keywords: [],
    ...partial,
  };
}

const designationSlot = {
  key: 'designation',
  source: 'device.designation',
  position: { x: -600, y: 800 },
  height: 250,
  rotation: 0,
  hAlign: 'right',
  vAlign: 'middle',
  keepUpright: true,
} as const;

const descriptionSlot = {
  key: 'description',
  source: 'device.description',
  position: { x: 600, y: 800 },
  height: 250,
  rotation: 0,
  hAlign: 'left',
  vAlign: 'middle',
  keepUpright: true,
} as const;

const conn = (
  id: string,
  defaultName: string,
  x: number,
  y: number,
  direction: 'up' | 'right' | 'down' | 'left',
): SymbolDefinition['connections'][number] => ({
  id,
  defaultName,
  position: { x, y },
  direction,
  nameLabel: null,
});

export const testSymbols = {
  /** Schützspule (Antrieb), Hauptfunktion. */
  coil: def(
    {
      key: 'test.coil',
      functionKind: 'contactorCoil',
      graphics: [
        line(0, 0, 0, 400),
        {
          kind: 'rectangle',
          origin: { x: -400, y: 400 },
          width: 800,
          height: 800,
          filled: false,
          stroke: S,
        },
        line(0, 1200, 0, 1600),
        line(-400, 400, 400, 1200, DASH),
      ],
      connections: [conn('c1', 'A1', 0, 0, 'up'), conn('c2', 'A2', 0, 1600, 'down')],
      textSlots: [designationSlot, descriptionSlot],
      keywords: ['spule', 'coil'],
    },
    'Testspule',
  ),
  /** Schließer. */
  contactNO: def(
    {
      key: 'test.contact.no',
      functionKind: 'contactNO',
      graphics: [
        line(0, 0, 0, 400),
        line(0, 400, -300, 1100, SW),
        line(0, 1200, 0, 1600),
        { kind: 'circle', center: { x: 0, y: 400 }, radius: 50, filled: true, stroke: S },
      ],
      connections: [conn('c1', '13', 0, 0, 'up'), conn('c2', '14', 0, 1600, 'down')],
      textSlots: [designationSlot],
    },
    'Testschließer',
  ),
  /** Öffner mit festem Text und gefülltem Dreieck. */
  contactNC: def(
    {
      key: 'test.contact.nc',
      functionKind: 'contactNC',
      graphics: [
        line(0, 0, 0, 400),
        line(0, 400, 150, 1100, SW),
        line(0, 1200, 0, 1600),
        {
          kind: 'polyline',
          points: [
            { x: -150, y: 700 },
            { x: -50, y: 700 },
            { x: -100, y: 850 },
          ],
          closed: true,
          filled: true,
          stroke: S,
        },
        {
          kind: 'text',
          position: { x: 250, y: 800 },
          content: 'NC',
          height: 200,
          rotation: 0,
          hAlign: 'left',
          vAlign: 'middle',
          keepUpright: true,
        },
      ],
      connections: [conn('c1', '21', 0, 0, 'up'), conn('c2', '22', 0, 1600, 'down')],
      textSlots: [designationSlot],
    },
    'Testöffner',
  ),
  /** Drehstrommotor mit Bogen, festen Texten und drei Anschlüssen oben. */
  motor: def(
    {
      key: 'test.motor',
      functionKind: 'motor',
      graphics: [
        line(-400, 0, -400, 400),
        line(0, 0, 0, 400),
        line(400, 0, 400, 400),
        { kind: 'circle', center: { x: 0, y: 1000 }, radius: 600, filled: false, stroke: SW },
        {
          kind: 'arc',
          center: { x: 0, y: 1250 },
          radius: 250,
          startAngle: 20_000,
          sweepAngle: 140_000,
          stroke: S,
        },
        {
          kind: 'text',
          position: { x: 0, y: 900 },
          content: 'M',
          height: 350,
          rotation: 0,
          hAlign: 'center',
          vAlign: 'middle',
          keepUpright: true,
        },
      ],
      connections: [
        conn('c1', 'U1', -400, 0, 'up'),
        conn('c2', 'V1', 0, 0, 'up'),
        conn('c3', 'W1', 400, 0, 'up'),
      ],
      textSlots: [
        { ...designationSlot, position: { x: -800, y: 1000 } },
        { ...descriptionSlot, position: { x: 800, y: 1000 } },
        {
          key: 'technicalData',
          source: 'device.property.technicalData',
          position: { x: 0, y: 1800 },
          height: 200,
          rotation: 90_000,
          hAlign: 'left',
          vAlign: 'bottom',
          keepUpright: false,
        },
      ],
    },
    'Testmotor',
  ),
  /** Erde (ohne Betriebsmittel). */
  earth: def(
    {
      key: 'test.earth',
      functionKind: 'earth',
      graphics: [
        line(0, 0, 0, 400),
        line(-300, 400, 300, 400),
        line(-200, 550, 200, 550),
        line(-100, 700, 100, 700),
      ],
      connections: [conn('c1', '', 0, 0, 'up')],
    },
    'Testerde',
  ),
  /** Klemme mit Eigenschaft als Textplatzhalter. */
  terminal: def(
    {
      key: 'test.terminal',
      functionKind: 'terminal',
      graphics: [
        line(0, 0, 0, 300),
        { kind: 'circle', center: { x: 0, y: 400 }, radius: 100, filled: false, stroke: S },
        line(0, 500, 0, 800),
      ],
      connections: [conn('c1', '1', 0, 0, 'up'), conn('c2', '2', 0, 800, 'down')],
      textSlots: [designationSlot],
    },
    'Testklemme',
  ),
} as const satisfies Record<string, SymbolDefinition>;

export type TestSymbolKey = keyof typeof testSymbols;

/** Alle Testsymbole in fester Reihenfolge. */
export const testSymbolList: readonly SymbolDefinition[] = Object.values(testSymbols);

/** Projektsymbol (Kopie im Projekt) für eine Testdefinition. */
export function testProjectSymbol(definition: SymbolDefinition, id: EntityId): ProjectSymbol {
  return {
    id,
    libraryId: TestLibraryId,
    libraryVersion: TestLibraryVersion,
    connectionGrid: TestConnectionGrid,
    definition,
  };
}
