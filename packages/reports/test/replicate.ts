import type { DocumentSnapshot, EntityId } from '@ecad/core';

/**
 * Großes Projekt = Beispielprojekt „Förderband“ `copies`-mal kopiert (je Kopie eigene Funktion `=A<k>`,
 * eigene Seiten, Betriebsmittel, Leisten, Kabel; Orte, Potenziale, Typen und Symbole gemeinsam).
 */
export function replicate(base: DocumentSnapshot, copies: number): DocumentSnapshot {
  const fn = base.structureNodes.find((n) => n.aspect === 'function');
  if (fn === undefined) throw new Error('Funktion fehlt');
  // Typ-Zuordnungen (Klemmen-/Kabeltyp) sind gemeinsam und bleiben einmal bestehen.
  const sharedOwner = (k: string): boolean => k === 'terminalType' || k === 'cableType';
  const baseAssignments = base.articleAssignments;
  const ownAssignments = baseAssignments.filter((a) => !sharedOwner(a.owner.kind));
  const own = new Set<EntityId>([
    fn.id,
    ...base.pages.map((p) => p.id),
    ...base.pageObjects.map((o) => o.id),
    ...base.devices.map((d) => d.id),
    ...base.terminalStrips.map((s) => s.id),
    ...base.stripEntries.map((e) => e.id),
    ...base.terminalBridges.map((b) => b.id),
    ...base.cables.map((c) => c.id),
    ...base.cableCores.map((c) => c.id),
    ...ownAssignments.map((a) => a.id),
  ]);
  const ownIds = [...own];
  const parts = {
    structureNodes: [fn],
    pages: base.pages,
    pageObjects: base.pageObjects,
    devices: base.devices,
    terminalStrips: base.terminalStrips,
    stripEntries: base.stripEntries,
    terminalBridges: base.terminalBridges,
    cables: base.cables,
    cableCores: base.cableCores,
    articleAssignments: ownAssignments,
  };
  const template = JSON.stringify(parts);
  const out: { [K in keyof typeof parts]: (typeof parts)[K][number][] } = {
    structureNodes: [],
    pages: [],
    pageObjects: [],
    devices: [],
    terminalStrips: [],
    stripEntries: [],
    terminalBridges: [],
    cables: [],
    cableCores: [],
    articleAssignments: [],
  };
  for (let k = 0; k < copies; k++) {
    const map = new Map<string, string>();
    ownIds.forEach((id, i) => {
      map.set(
        id,
        `${(k + 1).toString(16).padStart(8, '0')}-0000-4000-8000-${(i + 1).toString(16).padStart(12, '0')}`,
      );
    });
    const copy = JSON.parse(template, (_key, v: unknown) =>
      typeof v === 'string' ? (map.get(v) ?? v) : v,
    ) as typeof parts;
    for (const key of Object.keys(out) as (keyof typeof out)[]) {
      (out[key] as unknown[]).push(...(copy[key] as readonly unknown[]));
    }
    const node = out.structureNodes.at(-1);
    if (node !== undefined) {
      out.structureNodes[out.structureNodes.length - 1] = {
        ...node,
        code: `A${String(k + 1)}`,
        sortOrder: k + 1,
      };
    }
  }
  return {
    ...base,
    ...out,
    structureNodes: [...base.structureNodes.filter((n) => n.id !== fn.id), ...out.structureNodes],
    articleAssignments: [
      ...baseAssignments.filter((a) => sharedOwner(a.owner.kind)),
      ...out.articleAssignments,
    ],
    terminalBridges: out.terminalBridges.map((b) => ({ ...b, entryIds: [...b.entryIds].sort() })),
  };
}
