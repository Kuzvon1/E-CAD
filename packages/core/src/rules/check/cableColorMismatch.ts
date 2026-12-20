import { cableDesignationOfCore } from './cableCommon';
import { type CheckContext, type Finding, objectTarget } from './context';

/**
 * `cable.colorMismatch` (M5, ADR 0029): Leitung mit Ader, deren eigene Farbe gesetzt ist und von der
 * Aderfarbe abweicht (Kürzel nach IEC 60757; das Modell erzwingt die Schreibweise, verglichen wird exakt).
 * Ohne Farbe an Leitung oder Ader kein Befund.
 *
 * Eingestuft als Hinweis: Die Farbe ändert nichts an der Funktion, verlegt wird die Ader; eine abweichende
 * Leitungsfarbe ist meist ein übernommener Vorgabewert und macht nur die Unterlagen widersprüchlich.
 * (Schutzleiterfarbe GNYE an einer Nicht-PE-Ader wäre ein eigenes, strengeres Thema – nicht Teil dieser
 * Regel.)
 *
 * Ziel: die Leitung. Parameter `device` (Kabel), `name` (Ader), `number` (Farbe der Leitung), `numbers`
 * (Farbe der Ader) – Namen aus dem festen Parametersatz der Meldungstexte.
 */
export function checkCableColorMismatch(ctx: CheckContext): Finding[] {
  const { state } = ctx;
  if (state.cableCores.size === 0) return [];
  const out: Finding[] = [];
  for (const w of state.pageObjects.values()) {
    if (w.kind !== 'wire' || w.cableCoreId === undefined) continue;
    const own = w.attributes.color;
    const core = state.cableCores.get(w.cableCoreId);
    if (own === null || core === undefined || core.color === null) continue;
    if (own === core.color) continue;
    out.push({
      params: {
        device: cableDesignationOfCore(ctx, core),
        name: core.designation,
        number: own,
        numbers: core.color,
      },
      targets: [objectTarget(w)],
      pageIds: [w.pageId],
    });
  }
  return out;
}
