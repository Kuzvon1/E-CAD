import type { DocumentState } from '../contracts/commands';
import type { Device, SymbolInstanceObject } from '../contracts/device';
import type { Page } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type {
  CheckStripAssignments,
  FormatStripPinReference,
  ListStripDevices,
  StripPinRef,
  TerminalStrip,
} from '../contracts/terminals';
import { validationResult } from '../model/primitives';
import { getTerminalCableIndex } from '../model/state';
import { createStateView, checkInstanceAssignments } from '../model/terminalCableReferences';
import { checkStripAssignmentsShape } from '../model/terminalCableValidate';
import { formatDeviceDesignation, naturalCompareDesignation } from '../rules/deviceDesignation';
import { formatStripEntryLevelName, resolveStripSlots } from '../rules/stripRules';

/** Name eines Eintrags mit Ebene (nach `formatStripEntryLevelName`); unbekannt bzw. Zubehör → ''. */
function entryLabel(state: DocumentState, ref: StripPinRef): string {
  const entry = state.stripEntries.get(ref.entryId);
  if (entry === undefined || entry.kind === 'accessory') return '';
  return formatStripEntryLevelName(
    entry.name,
    ref.level,
    entry.kind === 'terminal' ? entry.levelCount : 1,
  );
}

/** Name der ganzen Klemme bzw. des Pins ohne Ebene (Symboltext `strip.entryName`); sonst '' wie `entryLabel`. */
function entryPlainName(state: DocumentState, entryId: string): string {
  const entry = state.stripEntries.get(entryId);
  return entry === undefined || entry.kind === 'accessory' ? '' : entry.name;
}

function referenceOf(
  state: DocumentState,
  ref: StripPinRef,
  options: Parameters<FormatStripPinReference>[2],
  name: string,
): string {
  if (name === '') return '';
  const entry = state.stripEntries.get(ref.entryId);
  const strip = entry === undefined ? undefined : state.terminalStrips.get(entry.stripId);
  const device = strip === undefined ? undefined : state.devices.get(strip.deviceId);
  if (device === undefined) return name;
  const designation = formatDeviceDesignation(device, state.structureNodes, {
    style: state.settings.designationStyle,
    mode: options.mode,
    relativeTo: options.relativeTo,
  });
  return `${designation}:${name}`;
}

/** Contract `FormatStripPinReference`: `-X1:1`, mehrstöckig `-X1:5.1`/`-X1:5.2`. Unbekannter Eintrag → ''. */
export const formatStripPinReference: FormatStripPinReference = (state, ref, options) =>
  referenceOf(state, ref, options, entryLabel(state, ref));

/** Contract `ListStripDevices`: alle Leisten mit Device, natürlich nach vollständigem Kennzeichen sortiert. */
export const listStripDevices: ListStripDevices = (state) => {
  const out: { strip: TerminalStrip; device: Device; key: string }[] = [];
  for (const strip of state.terminalStrips.values()) {
    const device = state.devices.get(strip.deviceId);
    if (device === undefined) continue;
    const key = formatDeviceDesignation(device, state.structureNodes, {
      style: state.settings.designationStyle,
      mode: 'full',
    });
    out.push({ strip, device, key });
  }
  out.sort(
    (a, b) =>
      naturalCompareDesignation(a.key, b.key) ||
      (a.strip.id < b.strip.id ? -1 : a.strip.id > b.strip.id ? 1 : 0),
  );
  return out.map(({ strip, device }) => ({ strip, device }));
};

/**
 * Contract `CheckStripAssignments`: dieselbe Prüfung wie der Validator (Form + Invarianten) für eine
 * geplante Zuordnung einer Instanz (z. B. UI-Vorprüfung vor einem Befehl).
 */
export const checkStripAssignments: CheckStripAssignments = (
  state,
  instance,
  assignments,
): EcadResult<void> =>
  validationResult(() => {
    checkStripAssignmentsShape(assignments, 'stripAssignments');
    checkInstanceAssignments(
      instance,
      createStateView(state, getTerminalCableIndex(state)),
      assignments,
      'stripAssignments',
    );
  });

/**
 * Text des Platzhalters `strip.entryName` (terminalCableModel.ts) nach `TerminalSettings.labelMode`:
 * `name` → `1`; `full` → `-X1:1` (Kennzeichen nach `DesignationSettings.displayMode` relativ zur Seite).
 * Mehrere Pins einer Instanz → durch `, ` getrennt in Slot-Reihenfolge; die Ebene wird nie angehängt (ganze Klemme, N3).
 * Ohne Zuordnung → ''.
 */
export function resolveStripEntryText(
  state: DocumentState,
  instance: SymbolInstanceObject,
  page: Page | undefined,
): string {
  const assignments = instance.stripAssignments;
  if (assignments === undefined) return '';
  const symbol = state.projectSymbols.get(instance.symbolId);
  if (symbol === undefined) return '';
  const entryIds: string[] = [];
  for (const slot of resolveStripSlots(symbol.definition)) {
    const first = slot.connectionIds[0];
    const ref = first === undefined ? undefined : assignments[first];
    if (ref !== undefined && !entryIds.includes(ref.entryId)) entryIds.push(ref.entryId);
  }
  const full = state.settings.terminals.labelMode === 'full';
  const parts = entryIds
    .map((entryId) =>
      full
        ? referenceOf(
            state,
            { entryId, level: 1 },
            {
              mode: state.settings.designation.displayMode,
              relativeTo: {
                functionNodeId: page?.functionNodeId ?? null,
                locationNodeId: page?.locationNodeId ?? null,
              },
            },
            entryPlainName(state, entryId),
          )
        : entryPlainName(state, entryId),
    )
    .filter((t) => t !== '');
  return parts.join(', ');
}
