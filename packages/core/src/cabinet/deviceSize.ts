import { resolveDeviceUsages } from '../articles/resolve';
import type { ArticleDimensions, ArticleUsage } from '../contracts/articles';
import { QuantityScale } from '../contracts/articles';
import type {
  CabinetDeviceSize,
  CabinetSizeAxis,
  ResolveCabinetDeviceSize,
} from '../contracts/cabinetLayout';
import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { Coord } from '../contracts/geometry';
import type { StripEntry, TerminalStrip } from '../contracts/terminals';

/**
 * Size of a device in the cabinet (ADR 0046). Which article applies is decided by the article resolution of M6
 * (`resolveDeviceUsages`: variants, terminal types, end plates); this module only reads dimensions.
 */

/** Article width × whole pieces, or `null` if the article has no width. */
function widthOf(dimensions: ArticleDimensions | undefined, quantity: number): Coord | null {
  const width = dimensions?.width ?? null;
  if (width === null || width <= 0) return null;
  return width * Math.max(1, Math.ceil(quantity / QuantityScale));
}

const known = (value: Coord | null | undefined): Coord | null =>
  value === null || value === undefined || value <= 0 ? null : value;

function largest(a: Coord | null, b: Coord | null): Coord | null {
  if (a === null) return b;
  return b === null ? a : Math.max(a, b);
}

function buildSize(
  state: DocumentState,
  width: Coord | null,
  height: Coord | null,
  depth: Coord | null,
  fallbackWidth: Coord,
  entries: CabinetDeviceSize['entries'],
  incomplete: ReadonlySet<CabinetSizeAxis>,
): CabinetDeviceSize {
  const missing: CabinetSizeAxis[] = [];
  if (width === null || incomplete.has('width')) missing.push('width');
  if (height === null || incomplete.has('height')) missing.push('height');
  if (depth === null || incomplete.has('depth')) missing.push('depth');
  const { fallbackHeight } = state.settings.cabinet;
  return {
    width: width ?? fallbackWidth,
    // A part without height may be higher than the known ones: assume at least the fallback.
    height: missing.includes('height') ? Math.max(height ?? 0, fallbackHeight) : (height ?? 0),
    depth,
    missing,
    entries,
  };
}

/** Width of an entry without any article or terminal type width. */
function entryFallbackWidth(state: DocumentState, entry: StripEntry): Coord {
  const settings = state.settings.cabinet;
  return entry.kind !== 'accessory' || entry.accessory === 'spacer'
    ? settings.fallbackTerminalWidth
    : settings.fallbackAccessoryWidth;
}

/** `usages`: main articles of the strip entries by entry ID. */
function stripSize(
  state: DocumentState,
  strip: TerminalStrip,
  usages: ReadonlyMap<EntityId, ArticleUsage>,
): CabinetDeviceSize {
  const entries: CabinetDeviceSize['entries'][number][] = [];
  let total = 0;
  let height: Coord | null = null;
  let depth: Coord | null = null;
  /** Axes that a width of any entry, or height or depth of a terminal, lacks. */
  const incomplete = new Set<CabinetSizeAxis>();
  for (const entryId of state.getStripEntryIds(strip.id)) {
    const entry = state.stripEntries.get(entryId);
    if (entry === undefined) continue;
    const usage = usages.get(entryId);
    const dimensions =
      usage === undefined ? undefined : state.articles.get(usage.articleId)?.dimensions;
    let width = widthOf(dimensions, usage?.quantity ?? QuantityScale);
    if (width === null && entry.kind === 'terminal' && entry.terminalTypeId !== null) {
      width = known(state.terminalTypes.get(entry.terminalTypeId)?.width);
    }
    const widthMissing = width === null;
    if (widthMissing) incomplete.add('width');
    // End brackets and plates often have no height or depth in the master data; only terminals count.
    if (entry.kind !== 'accessory') {
      if (known(dimensions?.height) === null) incomplete.add('height');
      if (known(dimensions?.depth) === null) incomplete.add('depth');
    }
    const applied = width ?? entryFallbackWidth(state, entry);
    entries.push({ entryId, start: total, width: applied, widthMissing });
    total += applied;
    height = largest(height, known(dimensions?.height));
    depth = largest(depth, known(dimensions?.depth));
  }
  const empty = entries.length === 0;
  return buildSize(
    state,
    empty ? null : total,
    height,
    depth,
    state.settings.cabinet.fallbackTerminalWidth,
    entries,
    incomplete,
  );
}

/** Sizes of several devices with a single article resolution. */
export function resolveCabinetDeviceSizes(
  state: DocumentState,
  deviceIds: readonly EntityId[],
): ReadonlyMap<EntityId, CabinetDeviceSize> {
  const main = new Map<EntityId, ArticleUsage>();
  const entries = new Map<EntityId, ArticleUsage>();
  // Usages are sorted by (device, sortIndex, assignment): the first hit is the main article.
  for (const usage of resolveDeviceUsages(state, deviceIds).usages) {
    if (usage.accessoryOf !== null || usage.bridgeId !== null) continue;
    if (usage.stripEntryId !== null) {
      if (!entries.has(usage.stripEntryId)) entries.set(usage.stripEntryId, usage);
    } else if (usage.origin === 'own' && !main.has(usage.deviceId)) {
      main.set(usage.deviceId, usage);
    }
  }
  const out = new Map<EntityId, CabinetDeviceSize>();
  for (const deviceId of deviceIds) {
    const strip = state.getStripByDevice(deviceId);
    if (strip?.kind === 'terminalStrip') {
      out.set(deviceId, stripSize(state, strip, entries));
      continue;
    }
    const usage = main.get(deviceId);
    const dimensions =
      usage === undefined ? undefined : state.articles.get(usage.articleId)?.dimensions;
    out.set(
      deviceId,
      buildSize(
        state,
        widthOf(dimensions, usage?.quantity ?? QuantityScale),
        known(dimensions?.height),
        known(dimensions?.depth),
        state.settings.cabinet.fallbackWidth,
        [],
        new Set(),
      ),
    );
  }
  return out;
}

export const resolveCabinetDeviceSize: ResolveCabinetDeviceSize = (state, deviceId) => {
  const size = resolveCabinetDeviceSizes(state, [deviceId]).get(deviceId);
  if (size === undefined) throw new Error(`cabinet: no size for device ${deviceId}`);
  return size;
};
