import { cableDesignationOfCore } from './cableCommon';
import { type CheckContext, type Finding, objectTarget } from './context';

/** Querschnitt (1/1000 mm²) als Zahl in mm² für Meldungstexte. */
const mm2 = (value: number): number => value / 1000;

/**
 * `cable.crossSectionMismatch` (M5, ADR 0029): Leitung mit Ader, deren eigener Querschnitt gesetzt ist und
 * vom Querschnitt der Ader abweicht. Die Ader ist der tatsächlich verlegte Leiter; ein abweichender Wert an
 * der Leitung widerspricht dem Kabel (Strombelastbarkeit/Absicherung werden am Leiter bemessen, IEC 60204-1
 * als Quelle für die Bemessung). Ohne Wert an Leitung oder Ader (z. B. Schirm) kein Befund.
 *
 * Eingestuft als Warnung (wahrscheinliches Versehen), nicht als Fehler: welcher Wert stimmt, kann die
 * Prüfung nicht entscheiden.
 *
 * Ziel: die Leitung. Parameter `device` (Kabel), `name` (Ader), `number` (Querschnitt der Leitung in mm²),
 * `numbers` (Querschnitt der Ader in mm²). Die Parameternamen folgen dem festen Parametersatz der
 * Meldungstexte (i18n-Test in apps/desktop).
 */
export function checkCableCrossSectionMismatch(ctx: CheckContext): Finding[] {
  const { state } = ctx;
  if (state.cableCores.size === 0) return [];
  const out: Finding[] = [];
  for (const w of state.pageObjects.values()) {
    if (w.kind !== 'wire' || w.cableCoreId === undefined) continue;
    const own = w.attributes.crossSection;
    const core = state.cableCores.get(w.cableCoreId);
    if (own === null || core === undefined || core.crossSection === null) continue;
    if (own === core.crossSection) continue;
    out.push({
      params: {
        device: cableDesignationOfCore(ctx, core),
        name: core.designation,
        number: mm2(own),
        numbers: mm2(core.crossSection),
      },
      targets: [objectTarget(w)],
      pageIds: [w.pageId],
    });
  }
  return out;
}
