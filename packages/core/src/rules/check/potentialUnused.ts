import { type CheckContext, type Finding } from './context';

/**
 * `potential.unused`: Potenzialdefinition ohne einen einzigen Potenzialverbinder. Projektweit
 * (kein Seitenbezug, bleibt auch bei Seitenauswahl erhalten).
 */
export function checkPotentialUnused(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  const potentials = [...ctx.state.potentials.values()].sort((a, b) =>
    ctx.naturalCompare(a.name, b.name),
  );
  for (const p of potentials) {
    if (ctx.state.getPotentialConnectorIds(p.id).length > 0) continue;
    out.push({ params: { name: p.name }, targets: [{ type: 'potential', potentialId: p.id }] });
  }
  return out;
}
