import type { DocumentState } from '../contracts/commands';
import type { DeviceDesignationFormatter, SymbolInstanceObject } from '../contracts/device';
import type { Page } from '../contracts/document';
import { formatDeviceDesignation } from '../rules/deviceDesignation';
import { resolveStripEntryText } from '../terminalCable/queries';

/**
 * An Zustand und Einstellungen gebundener Formatierer (Schreibweise aus `designationStyle`).
 * Standard für Szenenaufbau und Abfragen, solange kein anderer injiziert wird.
 */
export function createStateDesignationFormatter(state: DocumentState): DeviceDesignationFormatter {
  return (device, options) =>
    formatDeviceDesignation(device, state.structureNodes, {
      style: state.settings.designationStyle,
      mode: options?.mode ?? 'full',
      relativeTo: options?.relativeTo,
    });
}

/**
 * Löst die Textplatzhalter einer Symbolinstanz auf (Quellen siehe `SymbolTextSources`, symbol.ts).
 * Ergebnis: Slot-Schlüssel → Text. Anzeigeregel aus `state.settings.designation.displayMode`,
 * Bezug (`differing`) = Struktur der Seite. Instanz ohne Betriebsmittel → alle `device.*` leer;
 * `crossReference` ist in M2 immer leer; `strip.entryName` (M5) nach `resolveStripEntryText`;
 * unbekannte Quellen ergeben ''.
 */
export function resolveSymbolTextValues(
  state: DocumentState,
  instance: SymbolInstanceObject,
  formatDesignation: DeviceDesignationFormatter,
  page: Page | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  const symbol = state.projectSymbols.get(instance.symbolId);
  if (symbol === undefined) return out;
  const device = instance.deviceId === null ? undefined : state.devices.get(instance.deviceId);
  for (const slot of symbol.definition.textSlots) {
    const source: string = slot.source;
    let value = '';
    if (source === 'strip.entryName') {
      value = resolveStripEntryText(state, instance, page);
    } else if (device !== undefined) {
      if (source === 'device.designation') {
        value = formatDesignation(device, {
          mode: state.settings.designation.displayMode,
          relativeTo: {
            functionNodeId: page?.functionNodeId ?? null,
            locationNodeId: page?.locationNodeId ?? null,
          },
        });
      } else if (source === 'device.description') {
        value = device.description;
      } else if (source.startsWith('device.property.')) {
        value = device.properties[source.slice('device.property.'.length)] ?? '';
      }
    }
    out[slot.key] = value;
  }
  return out;
}
