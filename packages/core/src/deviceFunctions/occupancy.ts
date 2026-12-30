import type { ArticleAssignment } from '../contracts/articles';
import type { DocumentState } from '../contracts/commands';
import type {
  ComputeAllOccupancies,
  ComputeDeviceOccupancy,
  DeviceFunctionLookup,
  DeviceFunctionOccupancy,
  DeviceFunctionStock,
  DrawnPole,
  DrawnPoleResult,
  DrawnPoleStatus,
} from '../contracts/deviceFunctions';
import type { EntityId } from '../contracts/document';
import { drawnPlaces, drawnPolesOfDevice } from './drawn';
import {
  FittingPasses,
  MismatchPasses,
  StockPool,
  type NamedPass,
  type PlacesLookup,
} from './pool';
import { createDeviceFunctionLookup, resolveDeviceStock } from './stock';

/** Belegung eines Vorrats durch gezeichnete Pole (ADR 0086). Rechnet nur über Namen. */

const AllPasses: readonly NamedPass[] = [...FittingPasses, ...MismatchPasses];

interface NamedResult {
  readonly status: 'matched' | 'kindMismatch';
  readonly stockKey: string;
}

/**
 * Gezeichnete Pole über ihre Namen in den Vorrat eintragen: Durchgang für Durchgang über alle Pole, damit ein passender
 * Kontakt seinen Pol auch dann bekommt, wenn ein unpassender gleichen Namens weiter vorn gezeichnet ist.
 */
export function occupyByNames(
  pool: StockPool,
  drawn: readonly DrawnPole[],
): (NamedResult | null)[] {
  const out: (NamedResult | null)[] = new Array<NamedResult | null>(drawn.length).fill(null);
  let open = drawn.length;
  for (const pass of AllPasses) {
    if (open === 0) break;
    const status = FittingPasses.includes(pass) ? 'matched' : 'kindMismatch';
    for (const [i, d] of drawn.entries()) {
      if (out[i] !== null) continue;
      const slot = pool.findNamed(d, pass);
      if (slot === null) continue;
      pool.take(slot);
      out[i] = { status, stockKey: pool.poles[slot.indices[0] ?? 0]?.key ?? '' };
      open--;
    }
  }
  return out;
}

/**
 * Belegung aus Vorrat und gezeichneten Polen; `drawn` in Zeichenreihenfolge. Ohne `places` bleiben vertauschte Anschlüsse
 * an Schaltzeichen ohne Kontakt unerkannt.
 */
export function occupancyOf(
  stock: DeviceFunctionStock,
  drawn: readonly DrawnPole[],
  places?: PlacesLookup,
): DeviceFunctionOccupancy {
  const pool = new StockPool(stock.poles, places);
  const named = occupyByNames(pool, drawn);
  const free = pool.free();
  if (named.every((n) => n !== null)) {
    const results = drawn.map((d, i): DrawnPoleResult => {
      const n = named[i];
      return { drawn: d, status: n?.status ?? 'unchecked', stockKey: n?.stockKey ?? null };
    });
    return { stock, drawn: results, free };
  }

  // Abgeschnittener Vorrat: „zu viele“ wäre geraten, also wie unvollständig.
  const checkable = stock.complete && !stock.truncated;
  const known = new Set<string>();
  drawn.forEach((d, i) => {
    if (named[i] !== null) for (const n of d.names) known.add(n);
  });
  const none: ReadonlySet<string> = new Set();
  const results = drawn.map((d, i): DrawnPoleResult => {
    const n = named[i];
    if (n !== null && n !== undefined) return { drawn: d, status: n.status, stockKey: n.stockKey };
    let status: DrawnPoleStatus;
    if (d.names.some((name) => name !== '' && known.has(name))) status = 'repeated';
    else if (d.contactKind === null || !checkable) status = 'unchecked';
    else {
      const slots = pool.findUnitFree([d], none);
      if (slots === null) status = 'exceeded';
      else {
        for (const s of slots) pool.take(s);
        status = 'nameUnknown';
      }
    }
    for (const name of d.names) known.add(name);
    return { drawn: d, status, stockKey: null };
  });
  return { stock, drawn: results, free };
}

/**
 * Freie Namen zu den Polen mit Status `nameUnknown` (für die Meldung „frei ist …“), Schlüssel = Eintrag aus
 * `occupancy.drawn`. Dieselbe Rechnung wie beim Status.
 */
export function freeNamesForUnknown(
  occupancy: DeviceFunctionOccupancy,
): ReadonlyMap<DrawnPoleResult, readonly string[]> {
  const out = new Map<DrawnPoleResult, readonly string[]>();
  const pool = new StockPool(occupancy.free);
  const none: ReadonlySet<string> = new Set();
  for (const result of occupancy.drawn) {
    if (result.status !== 'nameUnknown') continue;
    for (const slot of pool.findUnitFree([result.drawn], none) ?? []) {
      pool.take(slot);
      out.set(result, slot.names);
    }
  }
  return out;
}

function occupancyIn(
  state: DocumentState,
  lookup: DeviceFunctionLookup,
  deviceId: EntityId,
  places: PlacesLookup = drawnPlaces(state),
): DeviceFunctionOccupancy | null {
  const stock = resolveDeviceStock(lookup, deviceId);
  return stock === null ? null : occupancyOf(stock, drawnPolesOfDevice(state, deviceId), places);
}

export const computeDeviceOccupancy: ComputeDeviceOccupancy = (state, deviceId) =>
  occupancyIn(state, createDeviceFunctionLookup(state), deviceId);

/** Nach Geräte-ID sortiert, damit auch die Reihenfolge der Map nicht von der Ladereihenfolge abhängt. */
export const computeAllOccupancies: ComputeAllOccupancies = (state) => {
  // Einmal gruppieren statt je Gerät im Index des Zustands nachzuschlagen.
  const byDevice = new Map<EntityId, ArticleAssignment[]>();
  for (const a of state.articleAssignments.values()) {
    if (a.owner.kind !== 'device') continue;
    const list = byDevice.get(a.owner.id);
    if (list === undefined) byDevice.set(a.owner.id, [a]);
    else list.push(a);
  }
  const lookup: DeviceFunctionLookup = {
    ...createDeviceFunctionLookup(state),
    assignmentsOfDevice: (id) => byDevice.get(id) ?? [],
  };
  const places = drawnPlaces(state);
  const out = new Map<EntityId, DeviceFunctionOccupancy>();
  for (const id of [...byDevice.keys()].sort()) {
    const occupancy = occupancyIn(state, lookup, id, places);
    if (occupancy !== null) out.set(id, occupancy);
  }
  return out;
};
