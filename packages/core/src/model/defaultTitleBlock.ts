import { BuiltinIds } from '../contracts/document';
import type {
  TemplateField,
  TemplateGraphic,
  TitleBlockDefinition,
  TitleBlockFieldSource,
  TitleBlockTemplate,
} from '../contracts/titleBlock';
import { TitleBlockFormat } from '../contracts/titleBlock';

/**
 * Eigener Entwurf der mitgelieferten Standardvorlage (ADR 0012): Rahmen mit breiterem Heftrand links,
 * Feldeinteilung, Schriftfeld 180 × 56 mm mit vier Zeilen. Keine Übernahme fremder Formulare.
 * Begriffe als i18n-Schlüssel `titleBlock.labels.<key>` mit deutschem Rückfalltext.
 */
const W = 18_000;
const ROW = 1_400;
const ROWS = 4;
const HALF = 9_000;

interface Cell {
  readonly key: string;
  readonly label: string;
  readonly source: TitleBlockFieldSource;
  readonly col: 0 | 1;
  readonly row: number;
  /** true = ganze Breite */
  readonly wide?: boolean;
}

const CELLS: readonly Cell[] = [
  { key: 'customer', label: 'Kunde', source: 'project.property.customer', col: 0, row: 0 },
  { key: 'title', label: 'Seitenbeschreibung', source: 'page.title', col: 1, row: 0 },
  { key: 'project', label: 'Projekt', source: 'project.name', col: 0, row: 1 },
  { key: 'designation', label: 'Kennzeichnung', source: 'page.designation', col: 1, row: 1 },
  {
    key: 'projectNumber',
    label: 'Projektnummer',
    source: 'project.property.projectNumber',
    col: 0,
    row: 2,
  },
  { key: 'drawnBy', label: 'Bearbeiter', source: 'page.field.drawnBy', col: 1, row: 2 },
  { key: 'company', label: 'Firma', source: 'project.property.company', col: 0, row: 3 },
  { key: 'date', label: 'Datum', source: 'page.field.date', col: 1, row: 3 },
];

function build(): TitleBlockDefinition {
  const graphics: TemplateGraphic[] = [
    {
      kind: 'rectangle',
      origin: { x: 0, y: 0 },
      width: W,
      height: ROW * ROWS,
      lineWidth: 50,
      fill: null,
    },
  ];
  for (let r = 1; r < ROWS; r++) {
    graphics.push({
      kind: 'line',
      start: { x: 0, y: r * ROW },
      end: { x: W, y: r * ROW },
      width: 25,
      lineType: 'solid',
    });
  }
  graphics.push({
    kind: 'line',
    start: { x: HALF, y: 0 },
    end: { x: HALF, y: ROW * ROWS },
    width: 25,
    lineType: 'solid',
  });
  const fields: TemplateField[] = [];
  for (const c of CELLS) {
    const x0 = c.col * HALF;
    const y0 = c.row * ROW;
    graphics.push({
      kind: 'text',
      position: { x: x0 + 150, y: y0 + 120 },
      content: c.label,
      labelKey: `titleBlock.labels.${c.key}`,
      height: 180,
      rotation: 0,
      hAlign: 'left',
      vAlign: 'top',
      font: 'standard',
    });
    fields.push({
      key: c.key,
      source: c.source,
      position: { x: x0 + 150, y: y0 + ROW - 150 },
      height: 350,
      hAlign: 'left',
      vAlign: 'baseline',
      font: 'standard',
      maxWidth: HALF - 300,
    });
  }
  // Blatt x / y rechts unten in der letzten Zelle (Datum) – eigene schmale Felder
  fields.push(
    {
      key: 'sheetIndex',
      source: 'page.index',
      position: { x: W - 1_700, y: 3 * ROW + ROW - 150 },
      height: 350,
      hAlign: 'right',
      vAlign: 'baseline',
      font: 'standard',
      maxWidth: 800,
    },
    {
      key: 'sheetCount',
      source: 'page.count',
      position: { x: W - 150, y: 3 * ROW + ROW - 150 },
      height: 350,
      hAlign: 'right',
      vAlign: 'baseline',
      font: 'standard',
      maxWidth: 800,
    },
  );
  graphics.push({
    kind: 'text',
    position: { x: W - 1_000, y: 3 * ROW + ROW - 150 },
    content: '/',
    labelKey: null,
    height: 350,
    rotation: 0,
    hAlign: 'center',
    vAlign: 'baseline',
    font: 'standard',
  });
  return {
    format: TitleBlockFormat.id,
    formatVersion: TitleBlockFormat.version,
    frame: {
      margins: { left: 2_000, top: 500, right: 500, bottom: 500 },
      lineWidth: 70,
      zones: { targetSize: 5_000, stripWidth: 500, textHeight: 250 },
    },
    titleBlock: { width: W, height: ROW * ROWS, graphics, fields },
  };
}

/** Definition der mitgelieferten Standardvorlage (eingefroren in Migration 2 der Datenbank). */
export const defaultTitleBlockDefinition: TitleBlockDefinition = build();

/** Mitgelieferte Standardvorlage als Entität (feste ID, `builtinKey = 'default'`). */
export const defaultTitleBlockTemplate: TitleBlockTemplate = {
  id: BuiltinIds.defaultTitleBlockTemplate,
  name: 'Standard',
  builtinKey: 'default',
  definition: defaultTitleBlockDefinition,
};
