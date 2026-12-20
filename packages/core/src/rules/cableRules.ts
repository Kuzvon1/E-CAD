import type {
  CableCore,
  CableCoreRole,
  FormatCableCoreSummary,
  PlanCoreAssignment,
} from '../contracts/cables';
import type { EntityId } from '../contracts/document';
import type { CrossSection } from '../contracts/wiring';

/**
 * Fachregeln für Kabel (ADR 0029). Eigene Formulierung; Orientierung: IEC 60757 (Farbkürzel),
 * IEC 60204-1 / IEC 60445 (Grün-Gelb nur für den Schutzleiter) und die verbreitete Kurzschreibweise
 * des Kabelaufbaus (`G` = mit grün-gelber Ader, `x` = ohne). Keine Normwiedergabe.
 */

/**
 * Querschnitt (1/1000 mm²) als Zahl ohne Einheit mit höchstens drei Nachkommastellen, ohne abschließende
 * Nullen, z. B. `1500` → `1,5`, `750` → `0,75`, `10000` → `10`.
 */
export function formatCrossSectionNumber(value: CrossSection, decimalSeparator: ',' | '.'): string {
  const whole = Math.trunc(value / 1000);
  const frac = Math.abs(value % 1000);
  if (frac === 0) return String(whole);
  const digits = String(frac).padStart(3, '0').replace(/0+$/, '');
  return `${String(whole)}${decimalSeparator}${digits}`;
}

/**
 * Kurzaufbau (`FormatCableCoreSummary`):
 * - Schirme (Rolle `shield`) zählen nicht als Ader; vorhanden → Zusatz `+SH` (mehrere: `+2SH`).
 * - Alle übrigen Adern gleicher Querschnitt: `<Anzahl>G<Querschnitt>`, wenn eine Schutzleiterader dabei
 *   ist, sonst `<Anzahl>x<Querschnitt>` (`4G1,5`, `4x0,75`).
 * - Gemischte Querschnitte: Gruppen gleichen Querschnitts in der Reihenfolge ihres ersten Auftretens,
 *   mit `+` verbunden; die Gruppe mit der Schutzleiterader schreibt `G` (`3x2,5+1G1,5`). HINWEIS: Für
 *   gemischte Aufbauten gibt es mehrere übliche Schreibweisen; diese ist ein eigener, eindeutiger Vorschlag.
 * - Ader ohne Querschnitt: `?` statt Zahl (sichtbare Lücke, nie still weggelassen).
 * - Nur Schirme: `SH`; leeres Kabel: ''.
 */
export const formatCableCoreSummary: FormatCableCoreSummary = (cores, decimalSeparator) => {
  let shields = 0;
  const groups: { cs: CrossSection | null; count: number; pe: boolean }[] = [];
  for (const core of cores) {
    if (core.role === 'shield') {
      shields += 1;
      continue;
    }
    let g = groups.find((x) => x.cs === core.crossSection);
    if (g === undefined) {
      g = { cs: core.crossSection, count: 0, pe: false };
      groups.push(g);
    }
    g.count += 1;
    if (core.role === 'protectiveEarth') g.pe = true;
  }
  const parts = groups.map(
    (g) =>
      `${String(g.count)}${g.pe ? 'G' : 'x'}${g.cs === null ? '?' : formatCrossSectionNumber(g.cs, decimalSeparator)}`,
  );
  const shield = shields === 0 ? '' : shields === 1 ? 'SH' : `${String(shields)}SH`;
  if (parts.length === 0) return shield;
  return shield === '' ? parts.join('+') : `${parts.join('+')}+${shield}`;
};

const compareCores = (a: CableCore, b: CableCore): number =>
  a.sortIndex - b.sortIndex || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Grün-Gelb kennzeichnet ausschließlich den Schutzleiter. */
const PE_COLOR = 'GNYE';

/**
 * Zuordnungsplan Leitung → Ader (`PlanCoreAssignment`), rein und deterministisch.
 * - Adern in Kabelreihenfolge (`sortIndex`, `id`); `freeCores` sind die vom Aufrufer als frei ermittelten.
 * - Eine Leitung ist „Schutzleiter“, wenn sie im PE/PEN-Netz liegt oder selbst grün-gelb ist. Sie bekommt
 *   nur eine Ader der Rolle `protectiveEarth`; jede andere Leitung nur eine Ader der Rolle `conductor`.
 *   Begründung: Die grün-gelbe Ader darf nie als aktiver Leiter dienen; umgekehrt eine schwarze Ader
 *   nicht stillschweigend zum Schutzleiter machen (HINWEIS: in mehradrigen Leitungen ist das unter
 *   Bedingungen zulässig, gehört aber zur bewussten Entscheidung des Anwenders → `setWireCore`).
 * - Schirme werden nie automatisch zugeordnet.
 * - `byColor`: zuerst alle Leitungen mit Farbe auf eine freie Ader gleicher Farbe (erlaubte Rolle), danach
 *   die übrigen wie `byOrder` in Leitungsreihenfolge.
 * - Keine passende freie Ader → `coreId: null`. Doppelt genannte Leitungen erhalten das Ergebnis ihres
 *   ersten Auftretens.
 */
export const planCoreAssignment: PlanCoreAssignment = (wires, freeCores, strategy) => {
  const cores = [...freeCores].sort(compareCores);
  const taken = new Set<EntityId>();
  const result = new Map<EntityId, EntityId | null>();
  const allowed = (w: (typeof wires)[number]): CableCoreRole =>
    w.protectiveEarth || w.color === PE_COLOR ? 'protectiveEarth' : 'conductor';
  const pick = (role: CableCoreRole, color: string | null): EntityId | null => {
    const c = cores.find(
      (x) => !taken.has(x.id) && x.role === role && (color === null || x.color === color),
    );
    if (c === undefined) return null;
    taken.add(c.id);
    return c.id;
  };
  if (strategy === 'byColor') {
    for (const w of wires) {
      if (result.has(w.wireId) || w.color === null) continue;
      const id = pick(allowed(w), w.color);
      if (id !== null) result.set(w.wireId, id);
    }
  }
  for (const w of wires) {
    if (result.has(w.wireId)) continue;
    result.set(w.wireId, pick(allowed(w), null));
  }
  return wires.map((w) => ({ wireId: w.wireId, coreId: result.get(w.wireId) ?? null }));
};
