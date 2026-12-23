/** Vorschlag für den nächsten Änderungsindex (Contract `SuggestRevisionLabel`, ADR 0060). */
import type { SuggestRevisionLabel } from '../contracts/revision';

/** Ohne I und O: Sie sehen aus wie 1 und 0. */
const Letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Bijektive Darstellung zur Basis 24: A = 1 … Z = 24, AA = 25. */
function letterValue(label: string): number {
  let value = 0;
  for (const c of label) {
    const digit = Letters.indexOf(c) + 1;
    if (digit === 0) return 0;
    value = value * Letters.length + digit;
  }
  return value;
}

function letterLabel(value: number): string {
  let label = '';
  for (let v = value; v > 0; v = Math.floor((v - 1) / Letters.length)) {
    label = `${Letters.charAt((v - 1) % Letters.length)}${label}`;
  }
  return label;
}

/**
 * Nachfolger des höchsten vergebenen Index im gewählten Schema: Lücken werden nicht aufgefüllt, ein Index läuft
 * nie rückwärts. Bezeichnungen außerhalb des Schemas zählen nicht mit, werden aber nicht doppelt vergeben.
 * Führende Nullen bleiben erhalten (`01` → `02`).
 */
export const suggestRevisionLabel: SuggestRevisionLabel = (state) => {
  const numbers = state.settings.revisions.labelScheme === 'numbers';
  const used = new Set<string>();
  let highest = 0;
  let width = 1;
  for (const { label } of state.revisions.values()) {
    const upper = label.toUpperCase();
    used.add(upper);
    const value = numbers ? (/^\d+$/.test(upper) ? Number(upper) : 0) : letterValue(upper);
    if (value >= highest && value > 0) {
      highest = value;
      width = numbers && upper.startsWith('0') ? upper.length : 1;
    }
  }
  const format = (v: number): string => (numbers ? String(v).padStart(width, '0') : letterLabel(v));
  let next = highest + 1;
  while (used.has(format(next))) next++;
  return format(next);
};
