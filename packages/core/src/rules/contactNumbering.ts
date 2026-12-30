import {
  ContactNumberingRules,
  type ContactNamingKeptReason,
  type NumberContacts,
} from '../contracts/contactNumbering';
import type { FunctionKind } from '../contracts/device';
import type { SymbolDefinition } from '../contracts/symbol';
import { groupBySharedConnection, resolveContactPoles } from './contactPoles';

/**
 * Kontakte automatisch nummerieren (M13, ADR 0081, Contract `contactNumbering.ts`). Eigene Festlegungen nach
 * verbreiteter Praxis, keine Normaussagen; Fachprüfung in `docs/reviews/M13-kontakte.md`.
 */

/** SPS-, Klemmen- und Steckersymbole: Ihre Namen kommen vom Kanal, von der Klemme oder vom Pin. */
const NotNumbered: ReadonlySet<FunctionKind> = new Set<FunctionKind>([
  'plcDigitalInput',
  'plcDigitalOutput',
  'plcAnalogInput',
  'plcAnalogOutput',
  'plcRelayOutput',
  'plcCounterInput',
  'plcPowerSupply',
  'terminal',
  'terminalDisconnect',
  'terminalPE',
  'terminalN',
  'terminalFuse',
  'plugPin',
  'socketPin',
]);

/** Hat das Symbol Kontaktpole, die gezählt werden dürfen? */
export function hasNumberableContacts(definition: SymbolDefinition): boolean {
  return !NotNumbered.has(definition.functionKind) && resolveContactPoles(definition).length > 0;
}

/**
 * Anschlüsse, die gemeinsam gezählt werden: je Pol, bei Kontaktart je Durchgang (M14) alle Pole mit gemeinsamem
 * Anschluss. Einzeln gezählt bekäme der gemeinsame Anschluss von jedem Pol einen anderen Namen.
 */
function numberedGroups(
  definition: SymbolDefinition,
): readonly { readonly connectionIds: readonly string[] }[] {
  const poles = resolveContactPoles(definition);
  if (definition.pathContactKinds === undefined) return poles;
  return groupBySharedConnection(poles).map((group) => ({
    connectionIds: [...new Set(group.flatMap((p) => p.connectionIds))],
  }));
}

const TwoDigits = /^[0-9]{2}$/;
const OneDigit = /^[1-9]$/;

/** Ordnungsziffern, die durch zweistellige Namen belegt sind. */
function takenOrdinals(occupied: ReadonlySet<string>): Set<number> {
  const out = new Set<number>();
  for (const n of occupied) if (TwoDigits.test(n)) out.add(Number(n[0]));
  return out;
}

/** Nächste freie Zahl ab `from + 1` bis `max`, danach von 1 an; `null`, wenn nichts frei ist. */
function nextFree(from: number, max: number, isTaken: (n: number) => boolean): number | null {
  for (let step = 1; step < max; step++) {
    const n = ((from - 1 + step) % max) + 1;
    if (!isTaken(n)) return n;
  }
  return null;
}

type Outcome = { readonly names: readonly string[] } | { readonly kept: ContactNamingKeptReason };

/** Hilfskontakt: gemeinsame Ordnungsziffer, Funktionsziffern wie in der Vorgabe. */
function numberAuxiliary(
  names: readonly string[],
  defaults: readonly string[],
  occupied: ReadonlySet<string>,
): Outcome | null {
  const ordinals = takenOrdinals(occupied);
  const conflict = names.some(
    (n) => occupied.has(n) || (TwoDigits.test(n) && ordinals.has(Number(n[0]))),
  );
  if (!conflict) return null;
  const first = names[0]?.[0];
  const matches = names.every(
    (n, i) => TwoDigits.test(n) && n.startsWith(first ?? '') && n[1] === defaults[i]?.[1],
  );
  const ordinal = Number(first);
  if (!matches || ordinal === 0) return { kept: 'custom' };
  if (ordinal > ContactNumberingRules.maxOrdinal) return { kept: 'overload' };
  if (!ordinals.has(ordinal)) return null;
  const free = nextFree(ordinal, ContactNumberingRules.maxOrdinal, (n) => ordinals.has(n));
  if (free === null) return { kept: 'exhausted' };
  return { names: names.map((n) => `${String(free)}${n.slice(1)}`) };
}

/** Einpoliger Hauptkontakt: Paar (2n−1)/(2n) in der Ausrichtung der Vorgabe. */
function numberMain(
  names: readonly string[],
  defaults: readonly string[],
  occupied: ReadonlySet<string>,
): Outcome | null {
  if (!names.some((n) => occupied.has(n))) return null;
  const numbers = names.map(Number);
  const pair = Math.ceil(Math.min(...numbers) / 2);
  const matches =
    names.length === 2 &&
    names.every((n, i) => OneDigit.test(n) && Number(n) % 2 === Number(defaults[i]) % 2) &&
    numbers.every((n) => Math.ceil(n / 2) === pair) &&
    pair <= ContactNumberingRules.maxMainPair;
  if (!matches) return { kept: 'custom' };
  const free = nextFree(
    pair,
    ContactNumberingRules.maxMainPair,
    (p) => occupied.has(String(2 * p - 1)) || occupied.has(String(2 * p)),
  );
  if (free === null) return { kept: 'exhausted' };
  return { names: numbers.map((n) => String(2 * free - (n % 2))) };
}

export const numberContacts: NumberContacts = ({ definition, connectionNames, occupiedNames }) => {
  if (!hasNumberableContacts(definition)) return { connectionNames, kept: [] };
  const defaults = new Map(definition.connections.map((c) => [c.id, c.defaultName]));
  const isMain = (ids: readonly string[]): boolean =>
    ids.every((id) => OneDigit.test(defaults.get(id) ?? ''));
  const poles = numberedGroups(definition);
  const mainPoles = poles.filter((p) => isMain(p.connectionIds)).length;

  const result = new Map(Object.entries(connectionNames));
  const kept: { connectionIds: readonly string[]; reason: ContactNamingKeptReason }[] = [];
  const occupied = new Set(occupiedNames);
  for (const { connectionIds } of poles) {
    const base = connectionIds.map((id) => defaults.get(id) ?? '');
    const names = connectionIds.map((id, i) => connectionNames[id] ?? base[i] ?? '');
    let outcome: Outcome | null;
    if (isMain(connectionIds)) {
      if (mainPoles === 1) outcome = numberMain(names, base, occupied);
      else outcome = names.some((n) => occupied.has(n)) ? { kept: 'multiPoleMain' as const } : null;
    } else if (base.every((n) => TwoDigits.test(n))) {
      outcome = numberAuxiliary(names, base, occupied);
    } else {
      outcome = names.some((n) => occupied.has(n)) ? { kept: 'custom' as const } : null;
    }
    let final = names;
    if (outcome !== null && 'kept' in outcome) {
      kept.push({ connectionIds, reason: outcome.kept });
    } else if (outcome !== null) {
      final = [...outcome.names];
      connectionIds.forEach((id, i) => {
        const name = final[i] ?? '';
        if (name === base[i]) result.delete(id);
        else result.set(id, name);
      });
    }
    for (const n of final) if (n !== '') occupied.add(n);
  }
  return { connectionNames: Object.fromEntries(result), kept };
};
