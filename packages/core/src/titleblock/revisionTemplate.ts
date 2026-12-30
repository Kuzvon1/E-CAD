/**
 * Schriftfeldvorlage „mit Änderungsliste“ (M10): die Standardvorlage mit drei Zeilen `page.revision.1` bis
 * `.3` darüber. Die mitgelieferte Vorlage bleibt unverändert; die neue ist eine eigene Vorlage des Projekts.
 */
import { addTitleBlockTemplate } from '../commands/templates';
import type { Command } from '../contracts/commands';
import type { TitleBlockRevisionColumn } from '../contracts/revision';
import type { TemplateField, TemplateGraphic, TitleBlockDefinition } from '../contracts/titleBlock';
import { defaultTitleBlockDefinition } from '../model/defaultTitleBlock';

const RowHeight = 600;
const Lines = 3;

const Columns: readonly {
  readonly column: TitleBlockRevisionColumn;
  readonly labelKey: string;
  readonly label: string;
  readonly x: number;
  readonly width: number;
}[] = [
  {
    column: 'label',
    labelKey: 'revisionIndex',
    label: 'Index',
    x: 0,
    width: 1_800,
  },
  { column: 'date', labelKey: 'revisionDate', label: 'Datum', x: 1_800, width: 2_700 },
  { column: 'description', labelKey: 'revisionChange', label: 'Änderung', x: 4_500, width: 9_500 },
  { column: 'author', labelKey: 'revisionName', label: 'Name', x: 14_000, width: 4_000 },
];

export function buildRevisionTitleBlockDefinition(): TitleBlockDefinition {
  const base = defaultTitleBlockDefinition;
  const { width, height, graphics, fields } = base.titleBlock;
  const added = RowHeight * (Lines + 1);
  const moved = graphics.map((g): TemplateGraphic => {
    switch (g.kind) {
      case 'line':
        return {
          ...g,
          start: { x: g.start.x, y: g.start.y + added },
          end: { x: g.end.x, y: g.end.y + added },
        };
      case 'rectangle':
      case 'image':
        return { ...g, origin: { x: g.origin.x, y: g.origin.y + added } };
      case 'text':
        return { ...g, position: { x: g.position.x, y: g.position.y + added } };
    }
  });

  const table: TemplateGraphic[] = [
    { kind: 'rectangle', origin: { x: 0, y: 0 }, width, height: added, lineWidth: 50, fill: null },
  ];
  for (let row = 1; row <= Lines; row++) {
    table.push({
      kind: 'line',
      start: { x: 0, y: row * RowHeight },
      end: { x: width, y: row * RowHeight },
      width: 25,
      lineType: 'solid',
    });
  }
  const lineFields: TemplateField[] = [];
  for (const c of Columns) {
    if (c.x > 0) {
      table.push({
        kind: 'line',
        start: { x: c.x, y: 0 },
        end: { x: c.x, y: added },
        width: 25,
        lineType: 'solid',
      });
    }
    table.push({
      kind: 'text',
      position: { x: c.x + 150, y: RowHeight - 150 },
      content: c.label,
      labelKey: `titleBlock.labels.${c.labelKey}`,
      height: 180,
      rotation: 0,
      hAlign: 'left',
      vAlign: 'baseline',
      font: 'standard',
    });
  }
  for (let line = 1; line <= Lines; line++) {
    for (const c of Columns) {
      lineFields.push({
        key: `revision${String(line)}${c.column}`,
        source: `page.revision.${line}.${c.column}`,
        position: { x: c.x + 150, y: (line + 1) * RowHeight - 150 },
        height: 250,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        maxWidth: c.width - 300,
      });
    }
  }

  return {
    ...base,
    titleBlock: {
      width,
      height: height + added,
      graphics: [...moved, ...table],
      fields: [
        ...fields.map((f) => ({ ...f, position: { x: f.position.x, y: f.position.y + added } })),
        ...lineFields,
      ],
    },
  };
}

/** Legt die Vorlage im Projekt an (ein Undo-Schritt). */
export function addRevisionTitleBlockTemplate(name: string): Command {
  return addTitleBlockTemplate(name, buildRevisionTitleBlockDefinition());
}
