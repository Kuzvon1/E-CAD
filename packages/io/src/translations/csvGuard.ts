/**
 * Schutz der CSV-Zellen gegen Formeln und Umdeutung, für jeden Text umkehrbar: Entscheidend ist der Text
 * ohne führende `'`. Ein von Hand geschriebenes `'s-Hertogenbosch` bleibt so erhalten.
 */
import { protectCell } from '../plc/spreadsheet';

const needsGuard = (value: string): boolean => {
  const bare = value.replace(/^'+/, '');
  return protectCell(bare) !== bare;
};

export const protect = (value: string): string => (needsGuard(value) ? `'${value}` : value);

export const unprotect = (value: string): string =>
  value.startsWith("'") && needsGuard(value) ? value.slice(1) : value;
