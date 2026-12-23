import type { CheckContext, Finding } from './context';

/**
 * `potential.voltageMissing` (M10): Verwendetes Potenzial ohne Spannungsangabe (außer PE und Signal). Ohne
 * Angabe greifen die Spannungsprüfungen nicht. Unbenutzte Potenziale meldet `potential.unused`.
 */
export function checkPotentialVoltageMissing(ctx: CheckContext): Finding[] {
  return [...ctx.state.potentials.values()]
    .filter(
      (p) =>
        p.type !== 'PE' &&
        p.type !== 'signal' &&
        p.voltage.trim() === '' &&
        ctx.state.getPotentialConnectorIds(p.id).length > 0,
    )
    .sort((a, b) => ctx.naturalCompare(a.name, b.name))
    .map((p) => ({
      params: { name: p.name },
      targets: [{ type: 'potential', potentialId: p.id }],
    }));
}
