import type { CableCore, CableCoreRole } from '../contracts/cables';
import type { DocumentState } from '../contracts/commands';
import type { DeviceDesignationFormatter } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import type { CrossSection, WireColor, WireEnd } from '../contracts/wiring';
import type { StripAccessoryKind, StripKind } from '../contracts/terminals';
import { formatCableCoreSummary } from '../rules/cableRules';
import { naturalCompareDesignation } from '../rules/deviceDesignation';
import { getPathAt } from '../rules/pagePaths';
import { formatStripPinReference } from '../terminalCable/queries';
import { pathLayout } from './tree';

/**
 * Navigator für Klemmenleisten und Kabel (M5 T5): abgeleitete Sicht, rein. Ergänzt den Betriebsmittel-
 * Navigator (`buildDeviceTree`) um die Gruppen „Klemmenleisten“ (Leiste → Einträge mit Seite.Pfad der
 * Darstellungen) und „Kabel“ (Kabel → Adern mit Zielen der zugeordneten Leitungen). Typen liegen in core
 * (kein Contract), weil nur die Oberfläche sie liest; Erweiterungen bleiben additiv.
 */

/** Darstellung eines Eintrags (Symbolinstanz) mit Seite.Pfad. */
export interface StripEntryRepresentation {
  readonly objectId: EntityId;
  readonly pageId: EntityId;
  /** Seitenkennung mit Strompfad, z. B. `=A1+S1/1.3`. */
  readonly pageLabel: string;
  /** Ebene der Darstellung (Doppelstock: 1 bzw. 2; Pins: 1). */
  readonly level: number;
}

export interface StripTreeEntry {
  readonly entryId: EntityId;
  readonly kind: 'terminal' | 'pin' | 'accessory';
  /** Klemmen-/Pinname; bei Zubehör die Beschriftung (kann leer sein). */
  readonly label: string;
  /** Nur Zubehör: Art (Text über i18n `navigator.accessory.<art>`). */
  readonly accessory: StripAccessoryKind | null;
  /** Ebenen einer Klemme (1 bei Pins und Zubehör). */
  readonly levelCount: number;
  /** Klemme/Pin ohne Darstellung (Reserve). Zubehör: immer `false`. */
  readonly reserve: boolean;
  readonly representations: readonly StripEntryRepresentation[];
}

export interface StripTreeNode {
  readonly type: 'strip';
  readonly stripId: EntityId;
  readonly deviceId: EntityId;
  readonly kind: StripKind;
  /** Vollständiges Kennzeichen der Leiste. */
  readonly label: string;
  readonly description: string;
  /** Einträge in Leistenreihenfolge. */
  readonly entries: readonly StripTreeEntry[];
}

export interface CableTreeCore {
  readonly coreId: EntityId;
  readonly designation: string;
  readonly color: WireColor | null;
  readonly crossSection: CrossSection | null;
  readonly role: CableCoreRole;
  /** Leitungen mit dieser Ader (nach ID). */
  readonly wireIds: readonly EntityId[];
  /** Ziele je Leitung als `von – nach` (Anschlüsse `-X2:1`, Potenziale, offene Enden `?`). */
  readonly targets: readonly string[];
  /** Ader ohne Leitung (Reserve). */
  readonly reserve: boolean;
}

export interface CableTreeNode {
  readonly type: 'cable';
  readonly cableId: EntityId;
  readonly deviceId: EntityId;
  readonly label: string;
  readonly description: string;
  /** Name des Kabeltyps oder ''. */
  readonly typeName: string;
  /** Kurzaufbau (`4G1,5`). */
  readonly summary: string;
  /** Kabeldefinitionslinien (Objekt-IDs, nach Seite und ID) für „Gehe zu“. */
  readonly definitionIds: readonly EntityId[];
  readonly cores: readonly CableTreeCore[];
}

export interface TerminalCableTree {
  /** Leisten nach Kennzeichen (natürlich sortiert). */
  readonly strips: readonly StripTreeNode[];
  /** Kabel nach Kennzeichen (natürlich sortiert). */
  readonly cables: readonly CableTreeNode[];
}

export interface TerminalCableTreeOptions {
  /** Filter auf Kennzeichen/Funktionstext (Groß-/Kleinschreibung egal), '' = alles. */
  readonly filter: string;
  readonly formatDesignation: DeviceDesignationFormatter;
  readonly formatPageLabel: (pageId: EntityId) => string;
  /** Dezimaltrennzeichen im Kurzaufbau (Standard `,`). */
  readonly decimalSeparator?: ',' | '.' | undefined;
}

const byLabel = <T extends { readonly label: string; readonly deviceId: EntityId }>(
  a: T,
  b: T,
): number =>
  naturalCompareDesignation(a.label, b.label) ||
  (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0);

/** Text eines Leitungsendes für die Zielangabe. */
function endText(state: DocumentState, end: WireEnd, format: DeviceDesignationFormatter): string {
  if (end.type === 'free') return '?';
  const o = state.pageObjects.get(end.objectId);
  if (o === undefined) return '?';
  if (o.kind === 'potentialConnector') return state.potentials.get(o.potentialId)?.name ?? '?';
  if (o.kind === 'continuation') return o.name;
  if (o.kind === 'junction') return '•';
  if (o.kind !== 'symbol' || end.type !== 'connection') return '?';
  const ref = o.stripAssignments?.[end.connectionId];
  if (ref !== undefined) {
    const text = formatStripPinReference(state, ref, { mode: 'full' });
    if (text !== '') return text;
  }
  const def = state.projectSymbols.get(o.symbolId)?.definition;
  const name =
    o.connectionNames[end.connectionId] ??
    def?.connections.find((c) => c.id === end.connectionId)?.defaultName ??
    end.connectionId;
  const device = o.deviceId === null ? undefined : state.devices.get(o.deviceId);
  return device === undefined ? name : `${format(device, { mode: 'full' })}:${name}`;
}

/** Navigator-Baum der Klemmenleisten und Kabel (rein, deterministisch). */
export function buildTerminalCableTree(
  state: DocumentState,
  options: TerminalCableTreeOptions,
): TerminalCableTree {
  const filter = options.filter.trim().toLowerCase();
  const matches = (label: string, productCode: string, description: string): boolean =>
    filter === '' ||
    label.toLowerCase().includes(filter) ||
    productCode.toLowerCase().includes(filter) ||
    description.toLowerCase().includes(filter);

  const strips: StripTreeNode[] = [];
  for (const strip of state.terminalStrips.values()) {
    const device = state.devices.get(strip.deviceId);
    if (device === undefined) continue;
    const label = options.formatDesignation(device, { mode: 'full' });
    if (!matches(label, device.productCode, device.description)) continue;
    const entries: StripTreeEntry[] = [];
    for (const id of state.getStripEntryIds(strip.id)) {
      const e = state.stripEntries.get(id);
      if (e === undefined) continue;
      if (e.kind === 'accessory') {
        entries.push({
          entryId: e.id,
          kind: 'accessory',
          label: e.label,
          accessory: e.accessory,
          levelCount: 1,
          reserve: false,
          representations: [],
        });
        continue;
      }
      const reps: StripEntryRepresentation[] = [];
      const seen = new Set<string>();
      for (const u of state.getStripEntryUsage(e.id)) {
        const key = `${u.objectId}|${String(u.level)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const o = state.pageObjects.get(u.objectId);
        if (o?.kind !== 'symbol') continue;
        const path = getPathAt(pathLayout(state, o.pageId), o.position.x);
        const page = options.formatPageLabel(o.pageId);
        reps.push({
          objectId: o.id,
          pageId: o.pageId,
          pageLabel: path === null ? page : `${page}.${path.label}`,
          level: u.level,
        });
      }
      entries.push({
        entryId: e.id,
        kind: e.kind,
        label: e.name,
        accessory: null,
        levelCount: e.kind === 'terminal' ? e.levelCount : 1,
        reserve: reps.length === 0,
        representations: reps,
      });
    }
    strips.push({
      type: 'strip',
      stripId: strip.id,
      deviceId: device.id,
      kind: strip.kind,
      label,
      description: device.description,
      entries,
    });
  }
  strips.sort(byLabel);

  const cables: CableTreeNode[] = [];
  for (const cable of state.cables.values()) {
    const device = state.devices.get(cable.deviceId);
    if (device === undefined) continue;
    const label = options.formatDesignation(device, { mode: 'full' });
    if (!matches(label, device.productCode, device.description)) continue;
    const cores: CableTreeCore[] = [];
    const summaryInput: CableCore[] = [];
    for (const id of state.getCableCoreIds(cable.id)) {
      const c = state.cableCores.get(id);
      if (c === undefined) continue;
      summaryInput.push(c);
      const wireIds = state.getCoreWireIds(c.id);
      const targets: string[] = [];
      for (const wid of wireIds) {
        const w = state.pageObjects.get(wid);
        if (w?.kind !== 'wire') continue;
        targets.push(
          `${endText(state, w.from, options.formatDesignation)} – ${endText(state, w.to, options.formatDesignation)}`,
        );
      }
      cores.push({
        coreId: c.id,
        designation: c.designation,
        color: c.color,
        crossSection: c.crossSection,
        role: c.role,
        wireIds,
        targets,
        reserve: wireIds.length === 0,
      });
    }
    const type = cable.cableTypeId === null ? undefined : state.cableTypes.get(cable.cableTypeId);
    cables.push({
      type: 'cable',
      cableId: cable.id,
      deviceId: device.id,
      label,
      description: device.description,
      typeName: type?.name ?? '',
      summary: formatCableCoreSummary(summaryInput, options.decimalSeparator ?? ','),
      definitionIds: state.getCableDefinitionIds(device.id),
      cores,
    });
  }
  cables.sort(byLabel);
  return { strips, cables };
}
