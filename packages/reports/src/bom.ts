import {
  computeCabinetMaterial,
  computeLineTotal,
  naturalCompareDesignation,
  resolveArticleUsages,
} from '@ecad/core';
import type {
  Article,
  ArticleReportBuildContext,
  ArticleUsage,
  ArticleUsageWarning,
  BillOfMaterialsModel,
  BomGroup,
  BomLine,
  BomOptions,
  BomTotal,
  BuildBillOfMaterials,
  Device,
  EntityId,
  ReportWarning,
} from '@ecad/core';
import { createReportResolver, NoStructure, type Structure } from './resolve';
import { drain, type Steps } from './steps';

/**
 * Stückliste (`BuildBillOfMaterials`, ADR 0035): rein und deterministisch aus `ctx.usages`.
 * - Eine Zeile je Artikel und Gruppe, Menge = Summe aller Verwendungen der Gruppe (Ganzzahl 1/1000).
 * - Gesamtpreis je Zeile = `computeLineTotal(Menge, Einzelpreis)`; Summen je Gruppe und gesamt als exakte
 *   Ganzzahlsummen je Währung (BigInt), Anzeige-Rundung erst im Bericht.
 * - Hutschienen und Kabelkanäle (ADR 0078): Profile mit Projektartikel zählen nach `computeCabinetMaterial`
 *   mit (ohne Verschnitt), gruppiert nach dem Ort des Schranks, ohne Betriebsmittel; ihr Zubehör wie sonst.
 *   Profile ohne Artikel fehlen (Regelprüfung). Ein Filter nach Betriebsmitteln schließt sie aus.
 * - Sortierung je Gruppe nach Hersteller, Bestellnummer (natürlich, codepunktbasiert); Gruppen nach
 *   Schlüssel natürlich ('' zuerst).
 * - Spalte „Betriebsmittel“: Kennzeichen der verwendenden Betriebsmittel; bei `none` und Gruppierung nach
 *   Hersteller/Warengruppe vollständig, bei `location` relativ zum Ort der Gruppe (`=A1-X2`), bei
 *   `function` relativ zur Funktion der Gruppe (`+S1-X2`).
 */

/**
 * Warnung der Stückliste mit der Gruppe ihrer Herkunft (`groupKey`; `null` = keine Gruppe bestimmbar).
 * Strukturell ein `ReportWarning`; `formatReportTable` setzt die Warnzeile ans Ende dieser Gruppe.
 */
export interface BomReportWarning extends ReportWarning {
  readonly groupKey: string | null;
}

/** Gruppenschlüssel einer Warnung des Modells (`null` ohne Angabe). */
export function warningGroupKey(warning: ReportWarning): string | null {
  const key = (warning as Partial<BomReportWarning>).groupKey;
  return typeof key === 'string' ? key : null;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

interface Accumulator {
  quantity: bigint;
  accessory: boolean;
  readonly deviceIds: Set<EntityId>;
}

interface GroupBuilder {
  readonly key: string;
  functionNodeId: EntityId | null;
  locationNodeId: EntityId | null;
  readonly lines: Map<EntityId, Accumulator>;
}

const MaxAmount = BigInt(Number.MAX_SAFE_INTEGER);

/** Summen je Währung; nicht sicher darstellbare Summen entfallen mit Warnzeile statt eines Fehlers. */
function totalsOf(
  sums: ReadonlyMap<string, bigint>,
  onTooLarge: (currency: string) => void,
): BomTotal[] {
  return [...sums.keys()].sort(cmp).flatMap((currency) => {
    const sum = sums.get(currency) ?? 0n;
    if (sum > MaxAmount || sum < -MaxAmount) {
      onTooLarge(currency);
      return [];
    }
    return [{ currency, amount: Number(sum) }];
  });
}

/** `computeLineTotal`, aber `null` statt `RangeError` oberhalb der sicheren Ganzzahl. */
function safeLineTotal(quantity: number, unitPrice: number): number | null {
  try {
    return computeLineTotal(quantity, unitPrice);
  } catch (cause) {
    if (cause instanceof RangeError) return null;
    throw cause;
  }
}

function warningOf(w: ArticleUsageWarning, groupKey: string | null): BomReportWarning {
  return { messageKey: `warnings.${w.code}`, params: w.params, groupKey };
}

export function* billOfMaterialsSteps(
  ctx: ArticleReportBuildContext,
  options: BomOptions,
): Steps<BillOfMaterialsModel> {
  const { state } = ctx;
  const resolver = createReportResolver(ctx);
  const usageModel =
    options.variant === undefined || options.variant === ctx.usages.variant
      ? ctx.usages
      : resolveArticleUsages(state, { variant: options.variant });
  const only = options.filter?.deviceIds === undefined ? null : new Set(options.filter.deviceIds);
  const grouping = options.grouping;

  const groupKeyOf = (node: Structure, article: Article): string => {
    switch (grouping) {
      case 'none':
        return '';
      case 'location':
        return resolver.locationText(node.locationNodeId);
      case 'function':
        return resolver.functionText(node.functionNodeId);
      case 'manufacturer':
        return article.manufacturer;
      case 'category':
        return article.category;
    }
  };

  const builders = new Map<string, GroupBuilder>();
  const ensure = (key: string, node: Structure): GroupBuilder => {
    let b = builders.get(key);
    if (b === undefined) {
      b = {
        key,
        functionNodeId: grouping === 'function' ? node.functionNodeId : null,
        locationNodeId: grouping === 'location' ? node.locationNodeId : null,
        lines: new Map(),
      };
      builders.set(key, b);
    }
    return b;
  };
  // Auch ohne Verwendungen gibt es bei `none` die eine Gruppe (Warnzeilen brauchen einen Platz).
  if (grouping === 'none') ensure('', NoStructure);
  const count = (
    builder: GroupBuilder,
    articleId: EntityId,
    quantity: number,
    accessory: boolean,
  ): Accumulator => {
    let acc = builder.lines.get(articleId);
    if (acc === undefined) {
      acc = { quantity: 0n, accessory: false, deviceIds: new Set() };
      builder.lines.set(articleId, acc);
    }
    acc.quantity += BigInt(quantity);
    acc.accessory ||= accessory;
    return acc;
  };

  const deviceById = state.devices;
  const included: ArticleUsage[] = [];
  // Die Artikelauflösung läuft beim ersten Zugriff am Stück: davor und danach ein Schritt.
  yield 'pause';
  const allUsages = usageModel.usages;
  yield;
  for (const u of allUsages) {
    if (u.origin === 'accessory' && !options.includeAccessories) continue;
    if (only !== null && !only.has(u.deviceId)) continue;
    included.push(u);
  }
  const groupOfDevice = new Map<EntityId, string>();
  for (const u of included) {
    const article = state.articles.get(u.articleId);
    const device = deviceById.get(u.deviceId);
    if (article === undefined || device === undefined) continue;
    const key = groupKeyOf(device, article);
    groupOfDevice.set(device.id, key);
    const builder = ensure(key, device);
    count(builder, u.articleId, u.quantity, u.origin === 'accessory').deviceIds.add(u.deviceId);
  }

  const materialWarnings: BomReportWarning[] = [];
  const materials = only === null ? computeCabinetMaterial(state) : [];
  for (const material of materials) {
    const article =
      material.articleId === null ? undefined : state.articles.get(material.articleId);
    if (article === undefined) continue;
    const node: Structure = { functionNodeId: null, locationNodeId: material.locationNodeId };
    const add = (target: Article, quantity: number, accessory: boolean): string => {
      const key = groupKeyOf(node, target);
      count(ensure(key, node), target.id, quantity, accessory);
      return key;
    };
    const groupKey = add(article, material.quantity, false);
    if (!options.includeAccessories) continue;
    for (const ref of article.accessories) {
      const manufacturer = ref.manufacturer === '' ? article.manufacturer : ref.manufacturer;
      const target = state.findArticleByKey({ manufacturer, orderNumber: ref.orderNumber });
      if (target === undefined) {
        materialWarnings.push({
          messageKey: 'warnings.accessoryMissing',
          params: { article: article.orderNumber, accessory: ref.orderNumber },
          groupKey: grouping === 'manufacturer' || grouping === 'category' ? null : groupKey,
        });
        continue;
      }
      // Menge je Einheit wie beim Zubehör der Betriebsmittel (1/1000, halb auf).
      add(target, Number((BigInt(material.quantity) * BigInt(ref.quantity) + 500n) / 1000n), true);
    }
  }

  const designationCache = new Map<string, string>();
  const designationOf = (device: Device, rel: Structure | null): string => {
    const cacheKey = `${device.id}\u0000${rel === null ? '' : `${rel.functionNodeId ?? ''}|${rel.locationNodeId ?? ''}`}`;
    let text = designationCache.get(cacheKey);
    if (text === undefined) {
      text = resolver.deviceText(device, rel ?? undefined);
      designationCache.set(cacheKey, text);
    }
    return text;
  };

  yield;
  const overall = new Map<string, bigint>();
  const overflow: BomReportWarning[] = [];
  const tooLarge =
    (groupKey: string | null) =>
    (currency: string): void => {
      overflow.push({ messageKey: 'warnings.totalTooLarge', params: { currency }, groupKey });
    };
  const groups: BomGroup[] = [...builders.values()]
    .sort((a, b) => (a.key === b.key ? 0 : naturalCompareDesignation(a.key, b.key)))
    .map((builder): BomGroup => {
      const rel: Structure | null =
        grouping === 'location'
          ? { functionNodeId: null, locationNodeId: builder.locationNodeId }
          : grouping === 'function'
            ? { functionNodeId: builder.functionNodeId, locationNodeId: null }
            : null;
      const entries = [...builder.lines.entries()]
        .flatMap(([articleId, acc]) => {
          const article = state.articles.get(articleId);
          return article === undefined ? [] : [{ article, acc }];
        })
        .sort(
          (a, b) =>
            naturalCompareDesignation(a.article.manufacturer, b.article.manufacturer) ||
            naturalCompareDesignation(a.article.orderNumber, b.article.orderNumber) ||
            cmp(a.article.id, b.article.id),
        );
      const sums = new Map<string, bigint>();
      let withoutPrice = 0;
      const lines: BomLine[] = entries.map(({ article, acc }, i): BomLine => {
        const quantity = Number(acc.quantity);
        const price = article.price;
        const totalPrice = price === null ? null : safeLineTotal(quantity, price.amount);
        if (price === null) withoutPrice++;
        else if (totalPrice === null) {
          overflow.push({
            messageKey: 'warnings.lineTotalTooLarge',
            params: { manufacturer: article.manufacturer, orderNumber: article.orderNumber },
            groupKey: builder.key,
          });
        } else {
          sums.set(price.currency, (sums.get(price.currency) ?? 0n) + BigInt(totalPrice));
          overall.set(price.currency, (overall.get(price.currency) ?? 0n) + BigInt(totalPrice));
        }
        const devices = [
          ...new Set(
            [...acc.deviceIds].flatMap((id) => {
              const d = deviceById.get(id);
              return d === undefined ? [] : [designationOf(d, rel)];
            }),
          ),
        ].sort(naturalCompareDesignation);
        return {
          position: i + 1,
          articleId: article.id,
          manufacturer: article.manufacturer,
          orderNumber: article.orderNumber,
          typeDesignation: article.typeDesignation,
          description: article.description,
          category: article.category,
          eclassCode: article.eclassCode,
          unit: article.unit,
          quantity,
          unitPrice: price,
          totalPrice,
          devices,
          containsAccessory: acc.accessory,
        };
      });
      return {
        key: builder.key,
        functionNodeId: builder.functionNodeId,
        locationNodeId: builder.locationNodeId,
        lines,
        totals: totalsOf(sums, tooLarge(builder.key)),
        linesWithoutPrice: withoutPrice,
      };
    });

  const warnings: BomReportWarning[] = [];
  for (const w of usageModel.warnings) {
    if (only !== null && w.deviceId !== null && !only.has(w.deviceId)) continue;
    const device = w.deviceId === null ? undefined : deviceById.get(w.deviceId);
    let groupKey: string | null = null;
    if (grouping === 'none') groupKey = '';
    else if (device !== undefined && (grouping === 'location' || grouping === 'function')) {
      groupKey =
        grouping === 'location'
          ? resolver.locationText(device.locationNodeId)
          : resolver.functionText(device.functionNodeId);
    }
    warnings.push(warningOf(w, groupKey));
  }
  // Dasselbe fehlende Zubehör (mehrere Schränke) nur einmal je Gruppe.
  const reported = new Set<string>();
  for (const w of materialWarnings) {
    const key = JSON.stringify([w.params, w.groupKey]);
    if (!reported.has(key)) {
      reported.add(key);
      warnings.push(w);
    }
  }
  if (overall.size > 1) {
    warnings.push({ messageKey: 'warnings.mixedCurrencies', params: {}, groupKey: null });
  }

  const totals = totalsOf(overall, tooLarge(null));
  warnings.push(...overflow);

  return {
    kind: 'billOfMaterials',
    variant: usageModel.variant,
    grouping,
    groups,
    totals,
    warnings,
  };
}

export const buildBillOfMaterials: BuildBillOfMaterials = (ctx, options) =>
  drain(billOfMaterialsSteps(ctx, options));

export { NoStructure };
