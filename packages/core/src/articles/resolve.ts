import type {
  ArticleAccessoryRef,
  ArticleAssignment,
  ArticleAssignmentPurpose,
  ArticleOwnerRef,
  ArticleUsage,
  ArticleUsageModel,
  ArticleUsageOrigin,
  ArticleUsageWarning,
  ResolveArticleUsages,
} from '../contracts/articles';
import { QuantityScale } from '../contracts/articles';
import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { StripEntry } from '../contracts/terminals';
import { articleKeyString } from './validateArticle';

/**
 * Auflösung der Artikelzuordnungen zu Verwendungen (ADR 0035, Contract `ResolveArticleUsages`). Rein und
 * deterministisch; Grundlage für Stückliste, Betriebsmittelliste, Regelprüfung und Eigenschaftenfenster.
 */

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Menge × Faktor / 1000, halb auf, exakt (BigInt gegen Überlauf). */
function scaled(quantity: number, factor: number): number {
  const n = BigInt(quantity) * BigInt(factor);
  return Number((n + BigInt(QuantityScale / 2)) / BigInt(QuantityScale));
}

/**
 * Wirksame Zuordnungen eines Besitzers: Variantenregel je Zweck. Hat der Besitzer Zuordnungen mit genau
 * der aktiven Variante (nicht leer), gelten nur diese, sonst die der Grundausführung.
 */
export function effectiveAssignments(
  state: DocumentState,
  owner: ArticleOwnerRef,
  variant: string,
  purpose: ArticleAssignmentPurpose = 'part',
): readonly ArticleAssignment[] {
  const ids = state.getAssignmentIds(owner);
  if (ids.length === 0) return [];
  const base: ArticleAssignment[] = [];
  const chosen: ArticleAssignment[] = [];
  for (const id of ids) {
    const a = state.articleAssignments.get(id);
    if (a?.purpose !== purpose) continue;
    if (a.variant === '') base.push(a);
    else if (a.variant === variant) chosen.push(a);
  }
  return variant !== '' && chosen.length > 0 ? chosen : base;
}

interface SortKey {
  readonly sortIndex: number;
}

/** Zwischenergebnis mit Sortierhilfe (`sortIndex` der Zuordnung). */
type Row = ArticleUsage & SortKey;

const OriginOrder: Readonly<Record<ArticleUsageOrigin, number>> = {
  own: 0,
  terminalType: 1,
  cableType: 2,
  accessory: 3,
};

function compareRows(a: Row, b: Row): number {
  return (
    cmp(a.deviceId, b.deviceId) ||
    a.sortIndex - b.sortIndex ||
    cmp(a.assignmentId, b.assignmentId) ||
    OriginOrder[a.origin] - OriginOrder[b.origin] ||
    cmp(a.accessoryOf ?? '', b.accessoryOf ?? '') ||
    cmp(a.articleId, b.articleId) ||
    cmp(a.stripEntryId ?? '', b.stripEntryId ?? '') ||
    cmp(a.bridgeId ?? '', b.bridgeId ?? '')
  );
}

const WarningOrder = [
  'accessoryMissing',
  'cableLengthMissing',
  'deviceWithoutArticle',
  'endPlateWithoutType',
] as const;

function compareWarnings(a: ArticleUsageWarning, b: ArticleUsageWarning): number {
  return (
    WarningOrder.indexOf(a.code) - WarningOrder.indexOf(b.code) ||
    cmp(a.deviceId ?? '', b.deviceId ?? '') ||
    cmp(JSON.stringify(a.params), JSON.stringify(b.params))
  );
}

/** Anzeigename eines Betriebsmittels in Warnungen (Produktkennzeichen). */
function productName(state: DocumentState, deviceId: EntityId): string {
  const d = state.devices.get(deviceId);
  return d === undefined ? '' : `-${d.productCode}`;
}

export const resolveArticleUsages: ResolveArticleUsages = (state, options) =>
  resolveScoped(state, options?.variant ?? state.settings.articles.activeVariant, null);

/**
 * Wie `resolveArticleUsages`, aber nur für die genannten Betriebsmittel (inkl. Leiste bzw. Kabel). Für das
 * Eigenschaftenfenster, damit eine Auswahl nicht das ganze Projekt auflösen muss. Ergebnis = Teilmenge des
 * vollständigen Ergebnisses (gleiche Reihenfolge).
 */
export function resolveDeviceUsages(
  state: DocumentState,
  deviceIds: readonly EntityId[],
  options?: { readonly variant?: string | undefined },
): ArticleUsageModel {
  return resolveScoped(
    state,
    options?.variant ?? state.settings.articles.activeVariant,
    new Set(deviceIds),
  );
}

function resolveScoped(
  state: DocumentState,
  variant: string,
  scope: ReadonlySet<EntityId> | null,
): ArticleUsageModel {
  const rows: Row[] = [];
  const warnings: ArticleUsageWarning[] = [];

  const push = (
    a: ArticleAssignment,
    origin: ArticleUsageOrigin,
    deviceId: EntityId,
    quantity: number,
    stripEntryId: EntityId | null,
    bridgeId: EntityId | null,
  ): void => {
    rows.push({
      articleId: a.articleId,
      quantity,
      origin,
      deviceId,
      assignmentId: a.id,
      stripEntryId,
      bridgeId,
      accessoryOf: null,
      sortIndex: a.sortIndex,
    });
  };
  const fixedQuantity = (a: ArticleAssignment): number => a.quantity;

  // --- Betriebsmittel (inkl. Leisten- und Kabel-Devices) -----------------------------------------
  const devices =
    scope === null
      ? [...state.devices.values()]
      : [...scope]
          .sort()
          .map((id) => state.devices.get(id))
          .filter((d): d is NonNullable<typeof d> => d !== undefined);
  const cables =
    scope === null
      ? [...state.cables.values()]
      : devices
          .map((d) => state.getCableByDevice(d.id))
          .filter((c): c is NonNullable<typeof c> => c !== undefined);
  const strips =
    scope === null
      ? [...state.terminalStrips.values()]
      : devices
          .map((d) => state.getStripByDevice(d.id))
          .filter((c): c is NonNullable<typeof c> => c !== undefined);

  for (const device of devices) {
    const own = effectiveAssignments(state, { kind: 'device', id: device.id }, variant);
    const isCable = state.getCableByDevice(device.id) !== undefined;
    if (own.length === 0 && !isCable && state.getStripByDevice(device.id) === undefined) {
      if (state.settings.articles.warnDevicesWithoutArticle) {
        warnings.push({
          code: 'deviceWithoutArticle',
          deviceId: device.id,
          params: { device: productName(state, device.id) },
        });
      }
    }
    if (!isCable) {
      for (const a of own) push(a, 'own', device.id, fixedQuantity(a), null, null);
    }
  }

  // --- Kabel: eigene, sonst vom Kabeltyp; Menge nach Länge ---------------------------------------
  for (const cable of cables) {
    let origin: ArticleUsageOrigin = 'own';
    let list = effectiveAssignments(state, { kind: 'device', id: cable.deviceId }, variant);
    if (list.length === 0 && cable.cableTypeId !== null) {
      list = effectiveAssignments(state, { kind: 'cableType', id: cable.cableTypeId }, variant);
      origin = 'cableType';
    }
    let lengthWarned = false;
    for (const a of list) {
      let quantity: number;
      if (a.quantityMode === 'perCableLength') {
        if (cable.length === null) {
          quantity = 0;
          if (!lengthWarned) {
            lengthWarned = true;
            warnings.push({
              code: 'cableLengthMissing',
              deviceId: cable.deviceId,
              params: { cable: productName(state, cable.deviceId) },
            });
          }
        } else {
          // Länge in mm = 1/1000 m; Menge in 1/1000 m
          quantity = scaled(cable.length, a.quantity);
        }
      } else {
        quantity = a.quantity;
      }
      push(a, origin, cable.deviceId, quantity, null, null);
    }
  }

  // --- Leisten: Einträge und Brücken -------------------------------------------------------------
  for (const strip of strips) {
    let lastTypeId: EntityId | null = null;
    for (const entryId of state.getStripEntryIds(strip.id)) {
      const entry: StripEntry | undefined = state.stripEntries.get(entryId);
      if (entry === undefined) continue;
      const own = effectiveAssignments(state, { kind: 'stripEntry', id: entry.id }, variant);
      if (entry.kind === 'terminal') {
        if (entry.terminalTypeId !== null) lastTypeId = entry.terminalTypeId;
        if (own.length > 0) {
          for (const a of own) push(a, 'own', strip.deviceId, fixedQuantity(a), entry.id, null);
        } else if (entry.terminalTypeId !== null) {
          const inherited = effectiveAssignments(
            state,
            { kind: 'terminalType', id: entry.terminalTypeId },
            variant,
            'part',
          );
          for (const a of inherited) {
            push(a, 'terminalType', strip.deviceId, fixedQuantity(a), entry.id, null);
          }
        }
      } else if (entry.kind === 'accessory' && entry.accessory === 'endPlate' && own.length === 0) {
        if (lastTypeId === null) {
          warnings.push({
            code: 'endPlateWithoutType',
            deviceId: strip.deviceId,
            params: { strip: productName(state, strip.deviceId) },
          });
        } else {
          const inherited = effectiveAssignments(
            state,
            { kind: 'terminalType', id: lastTypeId },
            variant,
            'endPlate',
          );
          for (const a of inherited) {
            push(a, 'terminalType', strip.deviceId, fixedQuantity(a), entry.id, null);
          }
        }
      } else {
        for (const a of own) push(a, 'own', strip.deviceId, fixedQuantity(a), entry.id, null);
      }
    }
    for (const bridgeId of state.getStripBridgeIds(strip.id)) {
      const owner: ArticleOwnerRef = { kind: 'terminalBridge', id: bridgeId };
      for (const a of effectiveAssignments(state, owner, variant)) {
        push(a, 'own', strip.deviceId, fixedQuantity(a), null, bridgeId);
      }
    }
  }

  // --- Zubehör der Artikel (eine Ebene) ----------------------------------------------------------
  const mains = rows.length;
  const resolved = new Map<string, EntityId | null>();
  for (let i = 0; i < mains; i++) {
    const main = rows[i];
    if (main === undefined || main.quantity === 0) continue;
    const article = state.articles.get(main.articleId);
    if (article === undefined || article.accessories.length === 0) continue;
    for (const ref of article.accessories) {
      const target = accessoryTarget(state, article.manufacturer, ref, resolved);
      if (target === null) {
        warnings.push({
          code: 'accessoryMissing',
          deviceId: main.deviceId,
          params: {
            article: article.orderNumber,
            accessory: ref.orderNumber,
          },
        });
        continue;
      }
      rows.push({
        articleId: target,
        quantity: scaled(main.quantity, ref.quantity),
        origin: 'accessory',
        deviceId: main.deviceId,
        assignmentId: main.assignmentId,
        stripEntryId: main.stripEntryId,
        bridgeId: main.bridgeId,
        accessoryOf: main.articleId,
        sortIndex: main.sortIndex,
      });
    }
  }

  rows.sort(compareRows);
  warnings.sort(compareWarnings);
  // Zubehör fehlt: je (Hauptartikel, Zubehör, Device) nur einmal melden
  const seen = new Set<string>();
  const uniqueWarnings = warnings.filter((w) => {
    const key = `${w.code}\u0000${w.deviceId ?? ''}\u0000${JSON.stringify(w.params)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const usages: ArticleUsage[] = rows.map(({ sortIndex: _sortIndex, ...usage }) => usage);
  return { variant, usages, warnings: uniqueWarnings };
}

function accessoryTarget(
  state: DocumentState,
  mainManufacturer: string,
  ref: ArticleAccessoryRef,
  cache: Map<string, EntityId | null>,
): EntityId | null {
  const manufacturer = ref.manufacturer === '' ? mainManufacturer : ref.manufacturer;
  const key = articleKeyString({ manufacturer, orderNumber: ref.orderNumber });
  if (cache.has(key)) return cache.get(key) ?? null;
  const found = state.findArticleByKey({ manufacturer, orderNumber: ref.orderNumber });
  const id = found?.id ?? null;
  cache.set(key, id);
  return id;
}
