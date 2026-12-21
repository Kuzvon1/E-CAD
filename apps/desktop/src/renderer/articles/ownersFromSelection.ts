import type {
  ArticleOwnerRef,
  DocumentState,
  EntityId,
  PropertyTarget,
} from '@ecad/core/contracts';

/**
 * Besitzer für „Artikel zuordnen“ aus der Auswahl auf der Zeichenfläche, wie die Gruppe „Artikel“ des
 * Eigenschaftenfensters: die Klemme bzw. der Pin einer Darstellung mit genau einem Leisteneintrag, sonst
 * das Betriebsmittel (Symbole und Kabeldefinitionslinien). Jeder Besitzer höchstens einmal, Reihenfolge
 * der Auswahl.
 */
export function ownersFromSelection(
  state: DocumentState | null,
  objectIds: readonly EntityId[],
): readonly ArticleOwnerRef[] {
  if (state === null) return [];
  const seen = new Set<EntityId>();
  const owners: ArticleOwnerRef[] = [];
  const add = (owner: ArticleOwnerRef): void => {
    if (seen.has(owner.id)) return;
    seen.add(owner.id);
    owners.push(owner);
  };
  for (const id of objectIds) {
    const object = state.pageObjects.get(id);
    if (object === undefined) continue;
    const entryIds =
      object.kind === 'symbol' && object.stripAssignments !== undefined
        ? [...new Set(Object.values(object.stripAssignments).map((r) => r.entryId))]
        : [];
    const [entryId] = entryIds;
    if (entryIds.length === 1 && entryId !== undefined && state.stripEntries.has(entryId)) {
      add({ kind: 'stripEntry', id: entryId });
      continue;
    }
    const deviceId =
      object.kind === 'symbol' || object.kind === 'cableDefinition' ? object.deviceId : null;
    if (deviceId !== null && state.devices.has(deviceId)) add({ kind: 'device', id: deviceId });
  }
  return owners;
}

/** Besitzer zum Ziel des Eigenschaftenfensters (leer bei Seiten und Objekten ohne Betriebsmittel). */
export function ownersFromTarget(
  state: DocumentState | null,
  target: PropertyTarget | null,
): readonly ArticleOwnerRef[] {
  if (state === null || target === null) return [];
  switch (target.type) {
    case 'device':
      return state.devices.has(target.id) ? [{ kind: 'device', id: target.id }] : [];
    case 'objects':
      return ownersFromSelection(state, target.ids);
    case 'page':
      return [];
  }
}
