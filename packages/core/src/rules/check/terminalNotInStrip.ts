import type { EntityId } from '../../contracts/document';
import { resolveStripSlots } from '../stripRules';
import { type CheckContext, type Finding, objectTarget } from './context';

/**
 * `terminal.notInStrip` (M5, ADR 0028): Symbolinstanz mit Klemmen-, Stift- oder Buchsenfunktion (das Symbol
 * hat Slots nach `resolveStripSlots`), aber ohne Leistenzuordnung (`stripAssignments` fehlt). Solche „losen“
 * Klemmen stammen meist aus Projekten vor M5 und fehlen in Klemmenplan und Leistenreihenfolge; der Befehl
 * „In Klemmenleiste übernehmen“ ordnet sie zu.
 *
 * Eingestuft als Hinweis: Eine lose Klemme ist elektrisch korrekt (sie verbindet wie bisher über ihre
 * Anschlüsse), nur die Dokumentation der Leiste (IEC 61082: Klemmenpläne als eigene Unterlage) ist
 * unvollständig.
 *
 * Ziel: die Instanz. Parameter `device`: Kennzeichen des Betriebsmittels der Instanz (ohne Betriebsmittel
 * der Symbolschlüssel).
 */
export function checkTerminalNotInStrip(ctx: CheckContext): Finding[] {
  const hasSlots = new Map<EntityId, boolean>();
  const out: Finding[] = [];
  for (const o of ctx.state.pageObjects.values()) {
    if (o.kind !== 'symbol' || o.stripAssignments !== undefined) continue;
    let slots = hasSlots.get(o.symbolId);
    const definition = ctx.state.projectSymbols.get(o.symbolId)?.definition;
    if (slots === undefined) {
      slots = definition !== undefined && resolveStripSlots(definition).length > 0;
      hasSlots.set(o.symbolId, slots);
    }
    if (!slots) continue;
    const designation = ctx.instanceDesignation(o);
    out.push({
      params: { device: designation === '' ? (definition?.key ?? '') : designation },
      targets: [objectTarget(o)],
      pageIds: [o.pageId],
    });
  }
  return out;
}
