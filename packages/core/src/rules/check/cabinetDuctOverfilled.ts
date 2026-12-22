import type { RuleCheckFunction } from './context';

/**
 * `cabinet.ductOverfilled` (M8, ADR 0049): registriert, noch ohne Befunde.
 *
 * Parameter des Meldungstexts: `name` (Schrank, Fläche), `code` (Kanal), `numbers` („Füllgrad / Grenzwert“ in %).
 * Ziel: `{ type: 'cabinetPart', surfaceId, part: { type: 'duct', id } }`.
 */
export const checkCabinetDuctOverfilled: RuleCheckFunction = () => []; // M8: T5
