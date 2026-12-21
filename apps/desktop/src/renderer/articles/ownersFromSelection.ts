import type { ArticleOwnerRef, DocumentState, EntityId } from '@ecad/core/contracts';

/**
 * Besitzer für „Artikel zuordnen“ aus der Auswahl auf der Zeichenfläche: Betriebsmittel der ausgewählten
 * Symboldarstellungen (auch Klemmen/Stecker, deren Leisten-Device) und Kabeldefinitionslinien. Jedes
 * Betriebsmittel kommt höchstens einmal vor, Reihenfolge der Auswahl.
 */
export function ownersFromSelection(
  state: DocumentState | null,
  objectIds: readonly EntityId[],
): readonly ArticleOwnerRef[] {
  if (state === null) return [];
  const seen = new Set<EntityId>();
  const owners: ArticleOwnerRef[] = [];
  for (const id of objectIds) {
    const object = state.pageObjects.get(id);
    if (object === undefined) continue;
    const deviceId =
      object.kind === 'symbol' || object.kind === 'cableDefinition' ? object.deviceId : null;
    if (deviceId === null || seen.has(deviceId) || !state.devices.has(deviceId)) continue;
    seen.add(deviceId);
    owners.push({ kind: 'device', id: deviceId });
  }
  return owners;
}
