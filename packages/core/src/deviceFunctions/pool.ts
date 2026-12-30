import { groupBySharedConnection } from '../rules/contactPoles';
import { FunctionMatchLevels } from '../contracts/deviceFunctions';
import type { DrawnPole, FunctionMatchLevel, StockPole } from '../contracts/deviceFunctions';
import { isMisplaced, placeNames, type SymbolPlaces } from './connectionPlaces';
import { matchLevel, sameNames, type PoleFeatures } from './match';

/**
 * Vorrat mit Belegung während einer Rechnung. Belegung, Vergabe, Vorschlag und Tausch suchen nur hierüber, damit sie
 * dieselben Regeln benutzen.
 */

/** Obergrenze der Versuche in `findShared`; Listen mit vielen gleichen Namen könnten sonst endlos rechnen. */
const MaxSharedTries = 20_000;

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
  /** Ohne Kontakt: Mehrere Namen sind nur der Reihe nach zugeordnet. */
  readonly uncertain?: true;
}

/**
 * Suche über Namen, in dieser Reihenfolge durchzuführen: `full` Namen und Art stimmen, `half` einzelner Kontakt trägt
 * die Namen einer Wechslerhälfte, `misplaced` Art und Namen stimmen, stehen aber an vertauschten Anschlüssen, danach
 * dieselben ohne Rücksicht auf die Art.
 */
export type NamedPass = 'full' | 'half' | 'misplaced' | 'fullAnyKind' | 'halfAnyKind';
export const FittingPasses: readonly NamedPass[] = ['full', 'half'];
export const MismatchPasses: readonly NamedPass[] = ['misplaced', 'fullAnyKind', 'halfAnyKind'];

/** Anschlüsse des Schaltzeichens zu einem gezeichneten Pol ohne Kontakt; `undefined`, wenn nicht bekannt. */
export type PlacesLookup = (pole: PoleFeatures) => SymbolPlaces | undefined;

interface Range {
  readonly start: number;
  readonly end: number;
}

/** Namen der Hälfte eines Wechslers [gemeinsam, Öffner, Schließer], gemeinsamer Anschluss zuerst. */
const halfNames = (pole: StockPole, mask: number): readonly string[] => [
  pole.names[0] ?? '',
  pole.names[mask === NoHalf ? 2 : 1] ?? '',
];

/** Je (unveränderlicher) Liste der Pole; viele Geräte tragen denselben Vorrat mehrmals durch die Rechnung. */
const rangeCache = new WeakMap<readonly StockPole[], readonly Range[]>();

export class StockPool {
  private readonly used: Uint8Array;
  private readonly all: Range;
  private ranges: readonly Range[] | null = null;

  constructor(
    readonly poles: readonly StockPole[],
    private readonly places: PlacesLookup = () => undefined,
  ) {
    this.used = new Uint8Array(poles.length);
    this.all = { start: 0, end: poles.length };
  }

  /** Funktionen als Bereiche; ihre Pole stehen im Vorrat immer hintereinander. */
  functions(): readonly Range[] {
    this.ranges ??= rangeCache.get(this.poles) ?? null;
    if (this.ranges === null) {
      const out: Range[] = [];
      let start = 0;
      for (let i = 1; i <= this.poles.length; i++) {
        if (this.poles[i]?.functionKey === this.poles[start]?.functionKey) continue;
        out.push({ start, end: i });
        start = i;
      }
      this.ranges = out;
      rangeCache.set(this.poles, out);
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

  /** Namen eines Platzes auf die Anschlüsse des gezeichneten Pols verteilt. */
  private placed(pole: PoleFeatures, slot: Slot): Slot {
    if (pole.contactKind !== null) return slot;
    const { names, uncertain } = placeNames(slot.names, pole.names, this.places(pole));
    return { ...slot, names, ...(uncertain ? { uncertain } : {}) };
  }

  /** Gleiche Namen an vertauschten Anschlüssen? Bei Schließer und Öffner sind beide Seiten gleichwertig. */
  private misplaced(pole: PoleFeatures, stock: StockPole, names: readonly string[]): boolean {
    if (pole.contactKind === 'CO' && stock.contactKind === 'CO') {
      return names.some((n, i) => n !== pole.names[i]);
    }
    return (
      pole.contactKind === null &&
      stock.contactKind === null &&
      isMisplaced(pole.names, names, this.places(pole))
    );
  }

  /** Platz mit genau den Namen des Pols; bei mehreren die beste Stufe, dann die Reihenfolge des Vorrats. */
  findNamed(pole: PoleFeatures, pass: NamedPass, within: Range = this.all): Slot | null {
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
          if (!sameNames(names, pole.names)) continue;
          const fits =
            (mask === NoHalf ? 'NO' : 'NC') === pole.contactKind &&
            matchLevel(pole, p) === 'changeoverHalf';
          if (!anyKind && !fits) continue;
          // Gleiche Namen an zwei Wechslern: zuerst der ganz freie, so wie die Vergabe jede Hälfte einzeln setzt.
          const slot: Slot = { indices: [i], mask, names };
          if (this.isFree(i)) return slot;
          second ??= slot;
        }
        continue;
      }
      let slot: Slot | null = null;
      if (this.isFree(i) && sameNames(p.names, pole.names)) {
        slot = { indices: [i], mask: Whole, names: p.names };
      } else if (p.names.length < pole.names.length) {
        const whole = this.wholeFunction(i, pole.names.length);
        if (whole !== null && sameNames(whole.names, pole.names)) slot = whole;
      }
      if (slot === null) continue;
      if (anyKind) return slot;
      const level = matchLevel(pole, p);
      if (level === null) continue;
      if (this.misplaced(pole, p, slot.names) !== (pass === 'misplaced')) continue;
      if (pass === 'misplaced') slot = this.placed(pole, slot);
      if (level === 'exact') return slot;
      second ??= slot;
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
      return this.placed(pole, { indices: [index], mask: Whole, names: p.names });
    }
    const whole = this.wholeFunction(index, pole.names.length);
    return whole === null ? null : this.placed(pole, whole);
  }

  // --- Einheiten: ein Pol oder alle Hauptkontakte eines mehrpoligen Schaltzeichens ----------------

  /** Wie `findNamed` für eine Einheit; mehrpolige Hauptkontakte nur vollständig aus EINER Funktion, der kleinsten. */
  findUnitNamed(unit: readonly PoleFeatures[], pass: NamedPass): readonly Slot[] | null {
    const [first] = unit;
    if (first === undefined) return null;
    if (unit.length === 1) {
      const slot = this.findNamed(first, pass);
      return slot === null ? null : [slot];
    }
    let best: readonly Slot[] | null = null;
    let bestSize = Infinity;
    for (const range of this.functions()) {
      const size = range.end - range.start;
      if (size < unit.length || size >= bestSize) continue;
      const slots: Slot[] = [];
      for (const pole of unit) {
        const slot = this.findNamed(pole, pass, range);
        if (slot === null) break;
        this.take(slot);
        slots.push(slot);
      }
      for (const slot of slots) this.release(slot);
      if (slots.length < unit.length) continue;
      best = slots;
      bestSize = size;
      if (size === unit.length) break;
    }
    return best;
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

  /**
   * Plätze für Kontakte mit gemeinsamem Anschluss (Wahlschalter mit Kontaktart je Durchgang). Jeder Anschluss bekommt
   * genau einen Namen: ein Wechsler für Öffner und Schließer oder Funktionen, die am gemeinsamen Anschluss gleich
   * heißen. Getrennte Kontakte 13/14 und 21/22 passen nicht. Die Namen folgen `connectionIds` des Pols.
   * Vorrang: Plätze mit einem Pol aus `preferred`, dann solche ohne Namen aus `avoid`, dann Reihenfolge des Vorrats.
   */
  findShared(
    group: readonly ConnectedPole[],
    avoid: ReadonlySet<string>,
    preferred: readonly string[] = [],
  ): readonly Slot[] | null {
    const wanted = new Set(preferred);
    const isWanted = (s: Slot): boolean =>
      s.indices.some((i) => wanted.has(this.poles[i]?.key ?? ''));
    return (
      (wanted.size === 0 ? null : this.searchShared(group, null, isWanted)) ??
      (avoid.size === 0 ? null : this.searchShared(group, avoid, null)) ??
      this.searchShared(group, null, null)
    );
  }

  private searchShared(
    group: readonly ConnectedPole[],
    avoid: ReadonlySet<string> | null,
    first: ((slot: Slot) => boolean) | null,
  ): readonly Slot[] | null {
    let tries = 0;
    const slots: Slot[] = [];
    const nameOf = new Map<string, string>();

    /** Namen dieses Pols oder `null`, wenn ein Anschluss schon anders heißt oder ein Name schon vergeben ist. */
    const place = (pole: ConnectedPole, names: readonly string[]): string[] | null => {
      const added: string[] = [];
      for (const [k, id] of pole.connectionIds.entries()) {
        const name = names[k] ?? '';
        const present = nameOf.get(id);
        if (present === name) continue;
        if (present !== undefined || [...nameOf.values()].includes(name)) {
          for (const a of added) nameOf.delete(a);
          return null;
        }
        nameOf.set(id, name);
        added.push(id);
      }
      return added;
    };

    const search = (n: number): boolean => {
      const pole = group[n];
      if (pole === undefined) return true;
      for (const level of FunctionMatchLevels) {
        for (const [i, p] of this.poles.entries()) {
          if (++tries > MaxSharedTries) return false;
          if (matchLevel(pole, p) !== level) continue;
          const half = level === 'changeoverHalf';
          const mask = !half ? Whole : pole.contactKind === 'NO' ? NoHalf : NcHalf;
          // Die andere Hälfte darf nur von dieser Gruppe belegt sein.
          const own = slots.some((s) => s.indices.includes(i));
          if (own ? ((this.used[i] ?? 0) & mask) !== 0 : !this.isFree(i)) continue;
          const base = half ? halfNames(p, mask) : p.names;
          if (base.length !== pole.connectionIds.length) continue;
          if (avoid !== null && base.some((name) => avoid.has(name))) continue;
          for (const names of base.length === 2 ? [base, [...base].reverse()] : [base]) {
            const slot: Slot = { indices: [i], mask, names };
            if (n === 0 && first !== null && !first(slot)) continue;
            const added = place(pole, names);
            if (added === null) continue;
            this.take(slot);
            slots.push(slot);
            const found = search(n + 1);
            this.release(slot);
            if (found) return true;
            slots.pop();
            for (const id of added) nameOf.delete(id);
          }
        }
      }
      return false;
    };
    return search(0) ? slots : null;
  }

  /**
   * Freie Plätze in der kleinsten ausreichenden Funktion (Vorschlag und Tausch, mehrpolige Hauptkontakte), möglichst ohne
   * Namen aus `avoid`.
   */
  findUnitSmallest(
    unit: readonly PoleFeatures[],
    avoid?: ReadonlySet<string>,
  ): readonly Slot[] | null {
    if (avoid !== undefined) {
      const clean = this.smallest(unit, (s) => !s.names.some((n) => avoid.has(n)));
      if (clean !== null) return clean;
    }
    return this.smallest(unit, () => true);
  }

  private smallest(
    unit: readonly PoleFeatures[],
    accepts: (slot: Slot) => boolean,
  ): readonly Slot[] | null {
    let best: readonly Slot[] | null = null;
    let bestSize = Infinity;
    for (const level of FunctionMatchLevels) {
      for (const range of this.functions()) {
        const slots = this.slotsWithin(unit, level, range);
        if (slots?.every(accepts) !== true) continue;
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

/**
 * Reihenfolge der Suche: Einheiten mit mehr Anschlüssen zuerst, sonst wie gegeben. Eine einpolige Sicherung nähme der
 * dreipoligen sonst einen Pol weg, und diese fände ihre Funktion nicht mehr. Hilfskontakte haben keine Größe.
 */
export function largestFirst<T extends readonly PoleFeatures[]>(units: readonly T[]): T[] {
  const size = (unit: T): number =>
    unit[0]?.circuit === 'auxiliary' ? 0 : unit.reduce((n, p) => n + p.names.length, 0);
  return [...units].sort((a, b) => size(b) - size(a));
}

/** Pol mit seinen Anschlüssen am Schaltzeichen. */
export type ConnectedPole = PoleFeatures & { readonly connectionIds: readonly string[] };

/**
 * Trennt Kontakte mit gemeinsamem Anschluss von den übrigen Polen. Gilt für jedes Schaltzeichen, auch ohne Kontaktart je
 * Durchgang (Wechslersymbol mit drei Ausgängen, zwei Schließer an einem Anschluss): Einzeln benannt bekäme der
 * gemeinsame Anschluss von jedem Pol einen anderen Namen.
 */
export function splitShared<T extends ConnectedPole>(
  poles: readonly T[],
  objectOf: (pole: T) => string,
): { readonly shared: T[][]; readonly rest: T[] } {
  const byObject = new Map<string, T[]>();
  for (const p of poles) {
    if (p.contactKind !== 'NO' && p.contactKind !== 'NC') continue;
    const list = byObject.get(objectOf(p));
    if (list === undefined) byObject.set(objectOf(p), [p]);
    else list.push(p);
  }
  const shared: T[][] = [];
  for (const list of byObject.values()) {
    if (list.length < 2) continue;
    for (const group of groupBySharedConnection(list)) if (group.length > 1) shared.push(group);
  }
  if (shared.length === 0) return { shared, rest: [...poles] };
  const taken = new Set(shared.flat());
  return { shared, rest: poles.filter((p) => !taken.has(p)) };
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
      // Hauptöffner und Hauptschließer eines Schaltzeichens sind am Artikel zwei Funktionen.
      const id = `${pole.contactKind === 'NC' ? 'NC' : ''}|${objectOf(pole)}`;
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
