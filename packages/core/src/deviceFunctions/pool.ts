import { FunctionMatchLevels } from '../contracts/deviceFunctions';
import type { DrawnPole, FunctionMatchLevel, StockPole } from '../contracts/deviceFunctions';
import { matchLevel, nameSetKey, type PoleFeatures } from './match';

/**
 * Vorrat mit Belegung während einer Rechnung. Belegung, Vergabe, Vorschlag und Tausch suchen nur hierüber, damit sie
 * dieselben Regeln benutzen.
 */

const NcHalf = 1;
const NoHalf = 2;
const Whole = 3;

/** Platz im Vorrat für einen gezeichneten Pol. */
export interface Slot {
  /** Meist ein Pol; bei Schaltzeichen ohne Kontakte auch alle Pole einer Funktion (dreipolige Sicherung). */
  readonly indices: readonly number[];
  /** Belegter Teil: ganzer Pol oder eine Hälfte eines Wechslers. */
  readonly mask: number;
  /** Namen für den gezeichneten Pol, Schreibweise des Artikels. */
  readonly names: readonly string[];
}

/**
 * Suche über Namen, in dieser Reihenfolge durchzuführen: `full` Namen und Art stimmen, `half` einzelner Kontakt trägt
 * die Namen einer Wechslerhälfte, danach dieselben ohne Rücksicht auf die Art.
 */
export type NamedPass = 'full' | 'half' | 'fullAnyKind' | 'halfAnyKind';
export const FittingPasses: readonly NamedPass[] = ['full', 'half'];
export const MismatchPasses: readonly NamedPass[] = ['fullAnyKind', 'halfAnyKind'];

interface Range {
  readonly start: number;
  readonly end: number;
}

/** Namen der Hälfte eines Wechslers [gemeinsam, Öffner, Schließer], gemeinsamer Anschluss zuerst. */
const halfNames = (pole: StockPole, mask: number): readonly string[] => [
  pole.names[0] ?? '',
  pole.names[mask === NoHalf ? 2 : 1] ?? '',
];

export class StockPool {
  private readonly used: Uint8Array;
  private readonly all: Range;
  private ranges: readonly Range[] | null = null;

  constructor(readonly poles: readonly StockPole[]) {
    this.used = new Uint8Array(poles.length);
    this.all = { start: 0, end: poles.length };
  }

  /** Funktionen als Bereiche; ihre Pole stehen im Vorrat immer hintereinander. */
  functions(): readonly Range[] {
    if (this.ranges === null) {
      const out: Range[] = [];
      let start = 0;
      for (let i = 1; i <= this.poles.length; i++) {
        if (this.poles[i]?.functionKey === this.poles[start]?.functionKey) continue;
        out.push({ start, end: i });
        start = i;
      }
      this.ranges = out;
    }
    return this.ranges;
  }

  take(slot: Slot): void {
    for (const i of slot.indices) this.used[i] = (this.used[i] ?? 0) | slot.mask;
  }
  private release(slot: Slot): void {
    for (const i of slot.indices) this.used[i] = (this.used[i] ?? 0) & ~slot.mask;
  }

  isFree(index: number): boolean {
    return this.used[index] === 0;
  }
  free(): StockPole[] {
    return this.poles.filter((_, i) => this.isFree(i));
  }

  /** Alle Pole einer Funktion ohne Kontaktart als ein Platz, wenn sie frei sind. `start` = ihr erster Pol. */
  private wholeFunction(start: number, nameCount: number): Slot | null {
    const first = this.poles[start];
    if (first?.contactKind !== null || first.poleIndex !== 0) return null;
    const indices: number[] = [];
    const names: string[] = [];
    for (let i = start; this.poles[i]?.functionKey === first.functionKey; i++) {
      if (!this.isFree(i)) return null;
      indices.push(i);
      names.push(...(this.poles[i]?.names ?? []));
    }
    return indices.length > 1 && names.length === nameCount
      ? { indices, mask: Whole, names }
      : null;
  }

  /** Platz mit genau den Namen des Pols; bei mehreren die beste Stufe, dann die Reihenfolge des Vorrats. */
  findNamed(pole: PoleFeatures, pass: NamedPass, within: Range = this.all): Slot | null {
    const wanted = nameSetKey(pole.names);
    const anyKind = pass === 'fullAnyKind' || pass === 'halfAnyKind';
    let second: Slot | null = null;
    for (let i = within.start; i < within.end; i++) {
      const p = this.poles[i];
      if (p === undefined) continue;
      if (pass === 'half' || pass === 'halfAnyKind') {
        if (p.contactKind !== 'CO' || pole.names.length !== 2) continue;
        for (const mask of [NcHalf, NoHalf]) {
          if (((this.used[i] ?? 0) & mask) !== 0) continue;
          const names = halfNames(p, mask);
          if (nameSetKey(names) !== wanted) continue;
          const fits =
            (mask === NoHalf ? 'NO' : 'NC') === pole.contactKind &&
            matchLevel(pole, p) === 'changeoverHalf';
          if (anyKind || fits) return { indices: [i], mask, names };
        }
        continue;
      }
      let slot: Slot | null = null;
      if (this.isFree(i) && nameSetKey(p.names) === wanted) {
        slot = { indices: [i], mask: Whole, names: p.names };
      } else if (p.names.length < pole.names.length) {
        const whole = this.wholeFunction(i, pole.names.length);
        if (whole !== null && nameSetKey(whole.names) === wanted) slot = whole;
      }
      if (slot === null) continue;
      if (anyKind) return slot;
      const level = matchLevel(pole, p);
      if (level === 'exact') return slot;
      if (level !== null) second ??= slot;
    }
    return second;
  }

  /** Platz am Pol `index`, wenn er ganz frei ist und auf dieser Stufe passt. */
  freeSlot(pole: PoleFeatures, index: number, level: FunctionMatchLevel): Slot | null {
    const p = this.poles[index];
    if (p === undefined || !this.isFree(index) || matchLevel(pole, p) !== level) return null;
    if (level === 'changeoverHalf') {
      const mask = pole.contactKind === 'NO' ? NoHalf : NcHalf;
      return { indices: [index], mask, names: halfNames(p, mask) };
    }
    if (p.names.length === pole.names.length) {
      return { indices: [index], mask: Whole, names: p.names };
    }
    return this.wholeFunction(index, pole.names.length);
  }

  // --- Einheiten: ein Pol oder alle Hauptkontakte eines mehrpoligen Schaltzeichens ----------------

  /** Wie `findNamed` für eine Einheit; mehrpolige Hauptkontakte nur vollständig aus EINER Funktion. */
  findUnitNamed(unit: readonly PoleFeatures[], pass: NamedPass): readonly Slot[] | null {
    const [first] = unit;
    if (first === undefined) return null;
    if (unit.length === 1) {
      const slot = this.findNamed(first, pass);
      return slot === null ? null : [slot];
    }
    for (const range of this.functions()) {
      if (range.end - range.start < unit.length) continue;
      const slots: Slot[] = [];
      for (const pole of unit) {
        const slot = this.findNamed(pole, pass, range);
        if (slot === null) break;
        this.take(slot);
        slots.push(slot);
      }
      for (const slot of slots) this.release(slot);
      if (slots.length === unit.length) return slots;
    }
    return null;
  }

  /** Freie Plätze für alle Pole der Einheit auf einer Stufe innerhalb einer Funktion, in deren Reihenfolge. */
  private slotsWithin(
    unit: readonly PoleFeatures[],
    level: FunctionMatchLevel,
    range: Range,
  ): readonly Slot[] | null {
    if (range.end - range.start < unit.length) return null;
    const slots: Slot[] = [];
    let i = range.start;
    for (const pole of unit) {
      let slot: Slot | null = null;
      while (slot === null && i < range.end) slot = this.freeSlot(pole, i++, level);
      if (slot === null) return null;
      slots.push(slot);
    }
    return slots;
  }

  /**
   * Nächste freie Plätze: Stufe für Stufe, darin zuerst solche ohne einen Namen aus `avoid`, dann Reihenfolge des
   * Vorrats.
   */
  findUnitFree(
    unit: readonly PoleFeatures[],
    avoid: ReadonlySet<string>,
    levels: readonly FunctionMatchLevel[] = FunctionMatchLevels,
  ): readonly Slot[] | null {
    const [first] = unit;
    if (first === undefined) return null;
    const known = (slots: readonly Slot[]): boolean =>
      slots.some((s) => s.names.some((n) => avoid.has(n)));
    for (const level of levels) {
      let fallback: readonly Slot[] | null = null;
      if (unit.length === 1) {
        for (let i = 0; i < this.poles.length; i++) {
          const slot = this.freeSlot(first, i, level);
          if (slot === null) continue;
          if (!known([slot])) return [slot];
          fallback ??= [slot];
        }
      } else {
        for (const range of this.functions()) {
          const slots = this.slotsWithin(unit, level, range);
          if (slots === null) continue;
          if (!known(slots)) return slots;
          fallback ??= slots;
        }
      }
      if (fallback !== null) return fallback;
    }
    return null;
  }

  /** Freie Plätze in der kleinsten ausreichenden Funktion (Vorschlag, mehrpolige Hauptkontakte). */
  findUnitSmallest(unit: readonly PoleFeatures[]): readonly Slot[] | null {
    let best: readonly Slot[] | null = null;
    let bestSize = Infinity;
    for (const level of FunctionMatchLevels) {
      for (const range of this.functions()) {
        const slots = this.slotsWithin(unit, level, range);
        if (slots === null) continue;
        let size = 0;
        for (let i = range.start; i < range.end; i++) if (this.isFree(i)) size++;
        if (size < bestSize) {
          best = slots;
          bestSize = size;
        }
      }
    }
    return best;
  }

  /** Vom Anwender gewählte Pole, wenn sie frei sind und passen; fehlende ergänzt dieselbe Funktion. */
  findUnitPreferred(
    unit: readonly PoleFeatures[],
    preferred: readonly string[],
  ): readonly Slot[] | null {
    const [first] = unit;
    if (first === undefined) return null;
    const wanted = new Set(preferred);
    for (const key of preferred) {
      const index = this.poles.findIndex((p) => p.key === key);
      if (index < 0) continue;
      const range = this.functions().find((r) => r.start <= index && index < r.end);
      if (range === undefined) continue;
      for (const level of FunctionMatchLevels) {
        if (unit.length === 1) {
          // Zeigt das Schaltzeichen die ganze Funktion, darf jeder ihrer Pole gewählt sein.
          const slot =
            this.freeSlot(first, index, level) ?? this.freeSlot(first, range.start, level);
          if (slot?.indices.includes(index) === true) return [slot];
          continue;
        }
        const candidates: { readonly index: number; readonly chosen: boolean }[] = [];
        for (let i = range.start; i < range.end; i++) {
          if (this.freeSlot(first, i, level) === null) continue;
          candidates.push({ index: i, chosen: wanted.has(this.poles[i]?.key ?? '') });
        }
        const chosen = [
          ...candidates.filter((c) => c.chosen),
          ...candidates.filter((c) => !c.chosen),
        ]
          .slice(0, unit.length)
          .map((c) => c.index)
          .sort((a, b) => a - b);
        const slots = unit.map((pole, i) => this.freeSlot(pole, chosen[i] ?? -1, level));
        if (slots.every((s) => s !== null)) return slots;
      }
    }
    return null;
  }
}

/** Mehrpolige Hauptkontakte eines Symbols gehören zusammen, alles andere wird einzeln gerechnet. */
export function groupUnits<T extends PoleFeatures>(
  poles: readonly T[],
  objectOf: (pole: T) => string,
): T[][] {
  const mains = new Map<string, T[]>();
  const units: T[][] = [];
  for (const pole of poles) {
    if (pole.contactKind !== null && pole.circuit === 'main') {
      const id = objectOf(pole);
      const group = mains.get(id);
      if (group !== undefined) {
        group.push(pole);
        continue;
      }
      const created = [pole];
      mains.set(id, created);
      units.push(created);
    } else units.push([pole]);
  }
  return units;
}

export const drawnUnits = (drawn: readonly DrawnPole[]): DrawnPole[][] =>
  groupUnits(drawn, (d) => d.objectId);
