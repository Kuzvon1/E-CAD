import { buildSymbolPreview } from '@ecad/render';
import type { DrawCommand, SymbolDefinition } from '@ecad/core/contracts';

/**
 * Vorschau eines Schaltzeichens in Dialogen (Funktionseditor, „Gerät einfügen“): feste Höhe, die Anschlussnamen in lesbarer Größe außerhalb der
 * Zeichnung. Am Blatt stehen sie neben der Leitung; so klein lägen sie auf den Linien. Alle Maße in Pixeln.
 */
export const PreviewSize = {
  /** Streifen für die Namen über und unter der Zeichnung. */
  strip: 13,
  font: 11,
  lineWidth: 1.2,
  /** Abstand zwischen zwei Namen und zwischen Name und Zeichnung. */
  gap: 4,
  /** Bis zu dieser Breite stehen alle Namen einer Seite ausgeschrieben da. */
  maxNamesWidth: 200,
  /** Sonst werden lange in der Mitte gekürzt: Oft unterscheidet erst das Ende. */
  maxLetters: 8,
} as const;

export type PreviewVariant = 'row' | 'large';

/** `row`: Zeile im Funktionseditor. `large`: einzeln neben einer Liste. Die Namen sind gleich groß. */
export const PreviewVariants: Readonly<
  Record<PreviewVariant, { readonly height: number; readonly maxDrawingWidth: number }>
> = {
  row: { height: 70, maxDrawingWidth: 150 },
  large: { height: 112, maxDrawingWidth: 220 },
};

export interface PreviewLabel {
  readonly text: string;
  readonly x: number;
  /** Grundlinie. */
  readonly y: number;
  readonly anchor: 'start' | 'middle' | 'end';
  readonly width: number;
}

export interface FunctionPreview {
  readonly width: number;
  readonly height: number;
  /** Verschiebung und Maßstab der Zeichnung (Pixel je 1/100 mm). */
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly drawing: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  };
  readonly commands: readonly DrawCommand[];
  readonly labels: readonly PreviewLabel[];
}

/** Reichlich geschätzte Breite; breite Buchstaben wie `W` zählen mehr. */
const textWidth = (text: string): number =>
  Array.from(text).reduce((sum, c) => sum + (/[A-Z…@%&]/.test(c) ? 0.8 : 0.6), 0) *
  PreviewSize.font;

const shorten = (name: string): string => {
  const letters = Array.from(name);
  return letters.length <= PreviewSize.maxLetters
    ? name
    : `${letters.slice(0, 4).join('')}…${letters.slice(4 - PreviewSize.maxLetters + 1).join('')}`;
};

/** Mitten so weit auseinanderschieben, dass sich nichts überdeckt; Reihenfolge und Schwerpunkt bleiben. */
export function spread(
  items: readonly { readonly at: number; readonly size: number }[],
  gap: number,
): readonly number[] {
  interface Block {
    readonly first: number;
    readonly offsets: readonly number[];
    /** Mittlere gewünschte Lage des ersten Eintrags. */
    readonly start: number;
  }
  const order = [...items.keys()].sort((a, b) => (items[a]?.at ?? 0) - (items[b]?.at ?? 0));
  const sorted = order.flatMap((i) => items[i] ?? []);
  const blocks: Block[] = [];
  const distance = (i: number): number =>
    ((sorted[i - 1]?.size ?? 0) + (sorted[i]?.size ?? 0)) / 2 + gap;
  sorted.forEach((item, i) => {
    let block: Block = { first: i, offsets: [0], start: item.at };
    for (;;) {
      const before = blocks.at(-1);
      if (before === undefined) break;
      const shift = (before.offsets.at(-1) ?? 0) + distance(block.first);
      if (before.start + shift <= block.start) break;
      blocks.pop();
      const n = before.offsets.length;
      const m = block.offsets.length;
      block = {
        first: before.first,
        offsets: [...before.offsets, ...block.offsets.map((o) => o + shift)],
        start: (before.start * n + (block.start - shift) * m) / (n + m),
      };
    }
    blocks.push(block);
  });
  const out = new Array<number>(items.length).fill(0);
  for (const b of blocks) {
    b.offsets.forEach((o, k) => {
      const index = order[b.first + k];
      if (index !== undefined) out[index] = b.start + o;
    });
  }
  return out;
}

function withStroke(command: DrawCommand, width: number): DrawCommand {
  if (!('stroke' in command) || command.stroke === null) return command;
  return {
    ...command,
    stroke: { ...command.stroke, width: Math.max(command.stroke.width, width) },
  };
}

export function functionPreview(
  definition: SymbolDefinition,
  color: string,
  variant: PreviewVariant = 'row',
): FunctionPreview {
  const { strip, font, lineWidth, gap } = PreviewSize;
  const { height, maxDrawingWidth } = PreviewVariants[variant];
  // Ohne Namen gebaut, sonst zählten ihre Plätze am Blatt zum Rahmen der Zeichnung.
  const { bounds: box, commands } = buildSymbolPreview(
    {
      ...definition,
      textSlots: [],
      connections: definition.connections.map((c) => ({ ...c, defaultName: '' })),
    },
    { color },
  );
  const w = Math.max(box.maxX - box.minX, 1);
  const h = Math.max(box.maxY - box.minY, 1);
  const room = height - 2 * strip;
  const scale = Math.min(room / h, maxDrawingWidth / w);
  const top = (height - h * scale) / 2;
  const bottom = top + h * scale;

  const rowWidth = (side: 'up' | 'down'): number =>
    definition.connections
      .filter((c) => c.direction === side && c.defaultName !== '')
      .reduce((sum, c) => sum + textWidth(c.defaultName) + gap, 0);
  const short = Math.max(rowWidth('up'), rowWidth('down')) > PreviewSize.maxNamesWidth;
  const named = definition.connections.flatMap((c) =>
    c.defaultName === ''
      ? []
      : [
          {
            text: short ? shorten(c.defaultName) : c.defaultName,
            direction: c.direction,
            x: (c.position.x - box.minX) * scale,
            y: top + (c.position.y - box.minY) * scale,
          },
        ],
  );
  const labels: PreviewLabel[] = [];
  for (const side of ['up', 'down'] as const) {
    const row = named.filter((n) => n.direction === side);
    const at = spread(
      row.map((n) => ({ at: n.x, size: textWidth(n.text) })),
      gap,
    );
    row.forEach((n, i) => {
      labels.push({
        text: n.text,
        x: at[i] ?? n.x,
        y: side === 'up' ? top - 3 : bottom + font - 1,
        anchor: 'middle',
        width: textWidth(n.text),
      });
    });
  }
  for (const side of ['left', 'right'] as const) {
    const column = named.filter((n) => n.direction === side);
    const at = spread(
      column.map((n) => ({ at: n.y, size: font })),
      1,
    );
    column.forEach((n, i) => {
      labels.push({
        text: n.text,
        x: side === 'left' ? -gap : w * scale + gap,
        y: (at[i] ?? n.y) + font * 0.36,
        anchor: side === 'left' ? 'end' : 'start',
        width: textWidth(n.text),
      });
    });
  }
  const left = Math.min(0, ...labels.map(labelLeft)) - 2;
  const right = Math.max(w * scale, ...labels.map((l) => labelLeft(l) + l.width)) + 2;
  return {
    width: Math.ceil(right - left),
    height,
    x: -left - box.minX * scale,
    y: top - box.minY * scale,
    scale,
    drawing: { left: -left, top, right: w * scale - left, bottom },
    commands: commands.map((c) => withStroke(c, lineWidth / scale)),
    labels: labels.map((l) => ({ ...l, x: l.x - left })),
  };
}

/** Linker Rand eines Namens. */
export function labelLeft(l: Pick<PreviewLabel, 'x' | 'width' | 'anchor'>): number {
  return l.anchor === 'start' ? l.x : l.anchor === 'end' ? l.x - l.width : l.x - l.width / 2;
}
