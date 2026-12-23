/**
 * Adressbereiche einer Baugruppe mit Unterbaugruppen (Review M9 W6). Das Dateimodell kennt je Baugruppe nur eine
 * Liste von Bereichen, nicht ihre Herkunft. Übernommen werden sie deshalb nur, wenn die Zuordnung über die
 * Kanalnummern eindeutig bleibt; sonst steht für die Richtung ein Bereich der Länge 0 im Modell: core ordnet damit
 * keine Adresse zu und meldet es je Kanal. Lieber keine Adresse als eine falsche.
 */
import type { PlcApcAddress, PlcApcIoType } from '@ecad/core';

export interface RangeChannel {
  readonly type: 'digital' | 'analog';
  readonly ioType: PlcApcIoType;
  /** Nummer in der Baugruppe, bei Unterbaugruppen weitergezählt. */
  readonly number: number;
  /** Nummer in der Datei. */
  readonly fileNumber: number;
  readonly length: number | null;
}

/** Die Baugruppe selbst oder eine Unterbaugruppe mit ihren eigenen Bereichen und Kanälen. */
export interface RangeUnit {
  readonly position: number | null;
  readonly ranges: PlcApcAddress[];
  readonly channels: RangeChannel[];
  readonly children: RangeUnit[];
}

const flatten = (unit: RangeUnit): RangeUnit[] => [unit, ...unit.children.flatMap(flatten)];

const widthOf = (c: RangeChannel): number => c.length ?? (c.type === 'digital' ? 1 : 16);

/** Die Bereiche nennen ihre Länge, und sie sind zusammen genau so lang wie die Kanäle. */
function fitsExactly(ranges: readonly PlcApcAddress[], channels: readonly RangeChannel[]): boolean {
  const total = ranges.reduce<number | null>(
    (sum, r) => (sum === null || r.length === null ? null : sum + r.length),
    0,
  );
  return total === channels.reduce((sum, c) => sum + widthOf(c), 0);
}

/** Die Zahlen sind genau `from`, `from` + 1, … */
const isBlock = (numbers: readonly number[], from: number): boolean =>
  [...numbers].sort((a, b) => a - b).every((n, i) => n === from + i);

/**
 * Legt die Reihenfolge weitergezählter Kanäle fest, ohne auf die Reihenfolge in der Datei zu bauen: an jeder
 * Stelle des Baums höchstens ein Zweig mit Kanälen, oder Zweige mit verschiedenen `PositionNumber`.
 */
function orderedByPosition(unit: RangeUnit, ioType: PlcApcIoType): boolean {
  const own = unit.channels.some((c) => c.ioType === ioType);
  const children = unit.children.filter((child) =>
    flatten(child).some((u) => u.channels.some((c) => c.ioType === ioType)),
  );
  if (!children.every((child) => orderedByPosition(child, ioType))) return false;
  if (children.length + (own ? 1 : 0) <= 1) return true;
  const positions = new Set(children.map((c) => c.position));
  return !own && !positions.has(null) && positions.size === children.length;
}

/** Bereiche einer Richtung oder `null`, wenn sie sich den Kanälen nicht eindeutig zuordnen lassen. */
function assignable(root: RangeUnit, ioType: PlcApcIoType): readonly PlcApcAddress[] | null {
  const units = flatten(root).map((unit) => ({
    unit,
    ranges: unit.ranges.filter((r) => r.ioType === ioType),
    channels: unit.channels.filter((c) => c.ioType === ioType),
  }));
  const ranged = units.filter((u) => u.ranges.length > 0);
  const wired = units.filter((u) => u.channels.length > 0);
  const all = ranged.flatMap((u) => u.ranges);
  const [only] = ranged;
  if (only === undefined || wired.length === 0) return all;

  // Ein Bereich an der Baugruppe selbst gilt für alle ihre Kanäle.
  if (ranged.length === 1 && only.unit === root) {
    const channels = wired.flatMap((u) => u.channels);
    if (channels.every((c) => c.number === c.fileNumber)) return all;
    // Weitergezählt: Jede Unterbaugruppe muss ab 0 zählen und ihr Platz die Reihenfolge festlegen. Fehlen Kanäle
    // in der Datei, wäre jede folgende Unterbaugruppe verschoben (Review M9 N16); das zeigt nur die Länge.
    const restarts = wired.every((u) =>
      (['digital', 'analog'] as const).every((type) =>
        isBlock(
          u.channels.filter((c) => c.type === type).map((c) => c.fileNumber),
          0,
        ),
      ),
    );
    return restarts && fitsExactly(all, channels) && orderedByPosition(root, ioType) ? all : null;
  }
  // Alle Kanäle und Bereiche in derselben Unterbaugruppe.
  if (wired.length === 1) return ranged.length === 1 && wired[0] === only ? all : null;

  // Sonst braucht jede Einheit genau ihre eigenen Bereiche, in der Folge der Kanalnummern.
  const inOrder = [...wired].sort(
    (a, b) =>
      Math.min(...a.channels.map((c) => c.number)) - Math.min(...b.channels.map((c) => c.number)),
  );
  if (ranged.length !== wired.length) return null;
  let next = 0;
  const exact = inOrder.every(({ ranges, channels }) => {
    const fits =
      fitsExactly(ranges, channels) &&
      isBlock(
        channels.map((c) => c.number),
        next,
      );
    next += channels.length;
    return fits;
  });
  return exact ? inOrder.flatMap((u) => u.ranges) : null;
}

/** Die Bereiche in der Reihenfolge der Datei; je Richtung ggf. umgeordnet oder durch die Marke ersetzt. */
export function moduleRanges(root: RangeUnit): PlcApcAddress[] {
  const queues = {
    input: assignable(root, 'input')?.slice() ?? null,
    output: assignable(root, 'output')?.slice() ?? null,
  };
  const marked = new Set<PlcApcIoType>();
  return flatten(root)
    .flatMap((u) => u.ranges)
    .flatMap(({ ioType }): PlcApcAddress[] => {
      const queue = queues[ioType];
      if (queue !== null) return queue.splice(0, 1);
      if (marked.has(ioType)) return [];
      marked.add(ioType);
      return [{ ioType, startAddress: 0, bitOffset: 0, length: 0 }];
    });
}
