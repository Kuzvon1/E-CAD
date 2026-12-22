import type { ParseNominalVoltage } from '../contracts/plc';

/**
 * Nennspannung aus einem Text (ADR 0041). Nur die eindeutige Form „Zahl V AC/DC“ wird gelesen (Dezimalkomma oder
 * -punkt, Groß-/Kleinschreibung und Leerzeichen egal). Alles andere (`0 V`, `4–20 mA`, `0–10 V`, `400/230 V AC`,
 * freie Zusätze) ergibt `null` und nimmt damit nicht an der Spannungsprüfung teil. 0 Volt ist ein
 * Bezugspotenzial, keine Nennspannung.
 */
const NominalPattern = /^\s*([0-9]+(?:[.,][0-9]+)?)\s*V\s*(AC|DC)\s*$/i;

export const parseNominalVoltage: ParseNominalVoltage = (text) => {
  const match = NominalPattern.exec(text);
  if (match === null) return null;
  const [, value = '', current = ''] = match;
  const volts = Number(value.replace(',', '.'));
  if (!Number.isFinite(volts) || volts <= 0) return null;
  return { volts, current: current.toUpperCase() === 'AC' ? 'AC' : 'DC' };
};
