import { type CheckContext, type Finding, objectTarget, sortedNetObjects } from './context';

/**
 * `wireNumber.inconsistent`: Bei Nummerierung `perNet` tragen Leitungen eines Netzes verschiedene
 * (nicht leere) Nummern, z. B. nachdem zwei nummerierte Netze verbunden wurden (ADR 0021). Leitungen
 * ohne Nummer zählen nicht. Ziele: je Nummer die erste Leitung.
 */
export function checkWireNumberInconsistent(ctx: CheckContext): Finding[] {
  if (ctx.state.settings.wires.numbering.mode !== 'perNet') return [];
  const out: Finding[] = [];
  for (const net of ctx.connectivity.nets) {
    if (net.wireIds.length < 2 || !net.pageIds.some((p) => ctx.isCheckedPage(p))) continue;
    const firstByNumber = new Map<string, ReturnType<typeof objectTarget>>();
    for (const w of sortedNetObjects(ctx, net.wireIds)) {
      if (w.kind !== 'wire' || w.attributes.number === '') continue;
      if (!firstByNumber.has(w.attributes.number))
        firstByNumber.set(w.attributes.number, objectTarget(w));
    }
    if (firstByNumber.size < 2) continue;
    const numbers = [...firstByNumber.keys()].sort((a, b) => ctx.naturalCompare(a, b));
    out.push({
      params: { net: net.name, numbers: numbers.join(', ') },
      targets: numbers.map((n) => firstByNumber.get(n)).filter((t) => t !== undefined),
      pageIds: net.pageIds,
    });
  }
  return out;
}
