import { createStateDesignationFormatter } from '@ecad/core';
import type { DocumentState, EntityId, SymbolDefinition } from '@ecad/core/contracts';

/**
 * Texte eines Schaltzeichens am Zeiger, das an ein vorhandenes Betriebsmittel kommt: dieselben Angaben, die nach dem
 * Absetzen auf dem Blatt stehen (`resolveSymbolTextValues`). Ohne Kennzeichen bleibt der Platzhalter `-K?`.
 */
export function devicePreviewTexts(
  state: DocumentState | null,
  deviceId: EntityId,
  pageId: EntityId | null,
  definition: SymbolDefinition,
): Readonly<Record<string, string>> | undefined {
  const device = state?.devices.get(deviceId);
  if (state === null || device === undefined) return undefined;
  const page = pageId === null ? undefined : state.pages.get(pageId);
  const designation = createStateDesignationFormatter(state)(device, {
    mode: state.settings.designation.displayMode,
    relativeTo: {
      functionNodeId: page?.functionNodeId ?? null,
      locationNodeId: page?.locationNodeId ?? null,
    },
  });
  const prefix = 'device.property.';
  const out: Record<string, string> = {};
  for (const { key, source } of definition.textSlots) {
    const name: string = source;
    if (name === 'device.designation') {
      if (device.productCode !== '') out[key] = designation;
    } else if (name === 'device.description') out[key] = device.description;
    else if (name.startsWith(prefix)) out[key] = device.properties[name.slice(prefix.length)] ?? '';
  }
  return out;
}
