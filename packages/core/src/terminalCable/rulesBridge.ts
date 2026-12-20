import type { CableCore, FormatCableCoreSummary } from '../contracts/cables';
import type { SymbolDefinition } from '../contracts/symbol';
import {
  ConnectorPinFunctionKinds,
  TerminalFunctionKinds,
  type ResolveStripSlots,
  type StripSlot,
} from '../contracts/terminals';
import { resolveBridgedConnections } from '../rules/connectivityRules';

/**
 * Brücke zu den Klemmen-/Kabelregeln aus rules/ (Aufgabe T2, standards-expert, docs/plans/M5.md).
 *
 * WARUM HIER: T1 (Modell, Validatoren, Layout) und T2 (rules/) laufen parallel. Bis T2 gemergt ist,
 * implementiert diese Datei die beiden benötigten Regeln LOKAL genau nach Contract (`ResolveStripSlots`
 * in terminals.ts, `FormatCableCoreSummary` in cables.ts). Nach dem Merge von T2 werden beide Funktionen
 * durch Re-Exporte aus `../rules` ersetzt (eine Stelle, alle Aufrufer in core bleiben unverändert).
 */

const TerminalKinds: ReadonlySet<string> = new Set(TerminalFunctionKinds);
const PinKinds: ReadonlySet<string> = new Set(ConnectorPinFunctionKinds);
const EMPTY: readonly StripSlot[] = Object.freeze([]);
const slotCache = new WeakMap<SymbolDefinition, readonly StripSlot[]>();

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Slots eines Symbols nach Contract `StripSlot` (terminals.ts). Ergebnis je Definition zwischengespeichert. */
export const resolveStripSlots: ResolveStripSlots = (definition) => {
  const known = slotCache.get(definition);
  if (known !== undefined) return known;
  let result: readonly StripSlot[] = EMPTY;
  const byId = new Map(definition.connections.map((c) => [c.id, c] as const));
  if (TerminalKinds.has(definition.functionKind)) {
    const grouped = new Set<string>();
    const groups: string[][] = [];
    for (const g of resolveBridgedConnections(definition)) {
      const ids = g.filter((id) => byId.has(id) && !grouped.has(id));
      if (ids.length === 0) continue;
      for (const id of ids) grouped.add(id);
      groups.push(ids.slice().sort(cmp));
    }
    for (const c of definition.connections) if (!grouped.has(c.id)) groups.push([c.id]);
    const minX = (g: readonly string[]): number =>
      Math.min(...g.map((id) => byId.get(id)?.position.x ?? 0));
    groups.sort((a, b) => minX(a) - minX(b) || cmp(a[0] ?? '', b[0] ?? ''));
    result = Object.freeze(
      groups.map(
        (g, i): StripSlot =>
          Object.freeze({ kind: 'terminalLevel', level: i + 1, connectionIds: Object.freeze(g) }),
      ),
    );
  } else if (PinKinds.has(definition.functionKind)) {
    const conns = [...definition.connections].sort(
      (a, b) => a.position.x - b.position.x || a.position.y - b.position.y || cmp(a.id, b.id),
    );
    result = Object.freeze(
      conns.map(
        (c): StripSlot =>
          Object.freeze({ kind: 'pin', level: 1, connectionIds: Object.freeze([c.id]) }),
      ),
    );
  }
  slotCache.set(definition, result);
  return result;
};

/** Querschnitt in 1/1000 mm² als Text mit Dezimaltrennzeichen, ohne abschließende Nullen (`1,5`, `0,75`). */
function formatCrossSectionValue(value: number, sep: ',' | '.'): string {
  const whole = Math.trunc(value / 1000);
  const frac = String(value % 1000)
    .padStart(3, '0')
    .replace(/0+$/, '');
  return frac === '' ? String(whole) : `${String(whole)}${sep}${frac}`;
}

/**
 * Kurzaufbau nach Contract `FormatCableCoreSummary` (cables.ts): `4G1,5` (mit Schutzleiter), `4x0,75`
 * (ohne), `+SH` für Schirm, gemischte Querschnitte `3x2,5+1x1,5`. Leeres Kabel → ''.
 */
export const formatCableCoreSummary: FormatCableCoreSummary = (cores, decimalSeparator) => {
  const conductors = cores.filter((c) => c.role !== 'shield');
  const hasShield = cores.some((c) => c.role === 'shield');
  if (conductors.length === 0) return hasShield ? 'SH' : '';
  const hasPe = conductors.some((c) => c.role === 'protectiveEarth');
  // Gruppen gleichen Querschnitts in Reihenfolge des ersten Auftretens
  const groups: { crossSection: CableCore['crossSection']; count: number }[] = [];
  for (const c of conductors) {
    const g = groups.find((x) => x.crossSection === c.crossSection);
    if (g === undefined) groups.push({ crossSection: c.crossSection, count: 1 });
    else g.count++;
  }
  const part = (g: (typeof groups)[number], sign: string): string =>
    g.crossSection === null
      ? String(g.count)
      : `${String(g.count)}${sign}${formatCrossSectionValue(g.crossSection, decimalSeparator)}`;
  const text =
    groups.length === 1 && groups[0] !== undefined
      ? part(groups[0], hasPe ? 'G' : 'x')
      : groups.map((g) => part(g, 'x')).join('+');
  return hasShield ? `${text}+SH` : text;
};
