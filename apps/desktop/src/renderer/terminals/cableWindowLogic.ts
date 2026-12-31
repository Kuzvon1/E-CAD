import {
  CableTypePresets,
  createCableType,
  createdEntityIds,
  naturalCompareDesignation,
} from '@ecad/core';
import {
  CableLimits,
  type CableCore,
  type CableTypeCore,
  type CableTypePreset,
  type ChangeSet,
  type Command,
  type EcadResult,
  type DocumentState,
  type EcadError,
  type EntityId,
} from '@ecad/core/contracts';

/**
 * Logik der Kabelfenster ohne React: Typauswahl (Projekttypen plus noch nicht vorhandene Vorlagen),
 * nächste Aderbezeichnung, Umordnen der Adern.
 */

/** Kabellänge in m mit dem Dezimaltrennzeichen der Sprache; das Modell führt ganze Millimeter. */
export function formatCableLength(value: number | null, language: 'de' | 'en'): string {
  if (value === null) return '';
  const text = String(value / 1000);
  return language === 'de' ? text.replace('.', ',') : text;
}

/** Eingabe in m → Millimeter; leer = keine Länge, `undefined` = ungültig. */
export function parseCableLength(text: string): number | null | undefined {
  const cleaned = text.trim().replace(/\s*m$/u, '').replace(',', '.');
  if (cleaned === '') return null;
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return undefined;
  const value = Math.round(Number(cleaned) * 1000);
  return value > 0 && value <= CableLimits.maxLength ? value : undefined;
}

/** Eintrag der Typauswahl: vorhandener Typ (`type:<id>`) oder Vorlage (`preset:<name>`). */
export interface CableTypeChoice {
  readonly value: string;
  readonly label: string;
  readonly preset: boolean;
}

export function cableTypeChoices(state: DocumentState): CableTypeChoice[] {
  const types = [...state.cableTypes.values()].sort((a, b) =>
    naturalCompareDesignation(a.name, b.name),
  );
  const names = new Set(types.map((t) => t.name));
  return [
    ...types.map((t) => ({ value: `type:${t.id}`, label: t.name, preset: false })),
    ...CableTypePresets.filter((p) => !names.has(p.name)).map((p) => ({
      value: `preset:${p.name}`,
      label: p.name,
      preset: true,
    })),
  ];
}

/** Vorlage zu einem Auswahlwert (`undefined` = keine Vorlage). */
export function presetOf(value: string): CableTypePreset | undefined {
  if (!value.startsWith('preset:')) return undefined;
  const name = value.slice('preset:'.length);
  return CableTypePresets.find((p) => p.name === name);
}

/**
 * Löst eine Typauswahl auf: `''` → kein Typ, `type:<id>` → vorhandener Typ, `preset:<name>` → legt den Typ
 * aus der Vorlage an (eigener Befehl, ein Undo-Schritt) und liefert dessen ID.
 */
export function resolveCableTypeChoice(
  value: string,
  execute: (command: Command) => EcadResult<ChangeSet>,
): { ok: true; cableTypeId: EntityId | null } | { ok: false; error: EcadError } {
  if (value === '') return { ok: true, cableTypeId: null };
  if (value.startsWith('type:')) return { ok: true, cableTypeId: value.slice('type:'.length) };
  const preset = presetOf(value);
  if (preset === undefined) return { ok: true, cableTypeId: null };
  const result = execute(createCableType(preset));
  if (!result.ok) return result;
  return { ok: true, cableTypeId: createdEntityIds(result.value, 'cableType')[0] ?? null };
}

/** Nächste Aderbezeichnung: höchste Zahl + 1, sonst Anzahl + 1. */
export function nextCoreDesignation(cores: readonly Pick<CableCore, 'designation'>[]): string {
  const numbers = cores
    .map((c) => (/^\d+$/.test(c.designation) ? Number(c.designation) : null))
    .filter((n): n is number => n !== null);
  const next = numbers.length > 0 ? Math.max(...numbers) + 1 : cores.length + 1;
  return String(next);
}

/** Neue Ader hinter den vorhandenen (Querschnitt der letzten Leiterader). */
export function newCore(cores: readonly CableCore[]): CableTypeCore {
  const last = [...cores].reverse().find((c) => c.role === 'conductor');
  return {
    designation: nextCoreDesignation(cores),
    color: null,
    crossSection: last?.crossSection ?? null,
    role: 'conductor',
  };
}

/** Aderreihenfolge um eine Zeile verschieben (`null` = ohne Wirkung). */
export function stepCores(
  order: readonly EntityId[],
  selected: readonly EntityId[],
  direction: -1 | 1,
): { coreIds: EntityId[]; beforeCoreId: EntityId | null } | null {
  const chosen = order.filter((id) => selected.includes(id));
  if (chosen.length === 0) return null;
  const indices = chosen.map((id) => order.indexOf(id));
  const first = Math.min(...indices);
  const last = Math.max(...indices);
  if (direction < 0) {
    if (first === 0) return null;
    return { coreIds: chosen, beforeCoreId: order[first - 1] ?? null };
  }
  if (last >= order.length - 1) return null;
  const rest = order.filter((id) => !chosen.includes(id));
  const after = order[last + 1];
  const pos = rest.indexOf(after ?? '');
  return { coreIds: chosen, beforeCoreId: rest[pos + 1] ?? null };
}

/** Aderzuordnung einer Leitung als Text „-W1:2“ (leer = keine). */
export function wireCoreLabel(
  state: DocumentState,
  coreId: EntityId | undefined,
  formatDevice: (deviceId: EntityId) => string,
): string {
  if (coreId === undefined) return '';
  const core = state.cableCores.get(coreId);
  const cable = core === undefined ? undefined : state.cables.get(core.cableId);
  if (core === undefined || cable === undefined) return '';
  return `${formatDevice(cable.deviceId)}:${core.designation}`;
}
