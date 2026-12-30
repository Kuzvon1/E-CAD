import { naturalCompareDesignation } from '@ecad/core';
import type {
  ArticleReportBuildContext,
  ArticleUsage,
  BuildDeviceList,
  Device,
  DeviceListEntryKind,
  DeviceListModel,
  DeviceListRow,
  EntityId,
  ReportFilter,
  ReportWarning,
} from '@ecad/core';
import type { BomReportWarning } from './bom';
import { formatScaled } from './format';
import { createReportResolver, structureOfDevice } from './resolve';
import { drain, sortSteps, type Steps } from './steps';

/**
 * Betriebsmittelliste (`BuildDeviceList`): alle Betriebsmittel (auch Leisten und Kabel) nach vollständigem
 * Kennzeichen natürlich sortiert. Artikel = wirksame eigene/geerbte Artikel des Betriebsmittels ohne
 * Zubehör und ohne Leisteneinträge/Brücken; Menge ungleich 1 als `n x Bestellnummer`. Technische Daten und
 * Bemerkung stammen aus den Geräteeigenschaften `technicalData`/`remark`. Pfad: Hauptdarstellung relativ
 * zur Struktur des Betriebsmittels. Warnungen (mit Gruppe des ersten betroffenen Betriebsmittels):
 * doppeltes Kennzeichen, Betriebsmittel ohne Kennzeichen.
 */
export function* deviceListSteps(
  ctx: ArticleReportBuildContext,
  filter?: ReportFilter,
): Steps<DeviceListModel> {
  const { state } = ctx;
  const r = createReportResolver(ctx);
  const only = filter?.deviceIds === undefined ? null : new Set(filter.deviceIds);

  const usagesOf = new Map<EntityId, ArticleUsage[]>();
  // Die Artikelauflösung läuft beim ersten Zugriff am Stück: davor und danach ein Schritt.
  yield 'pause';
  const allUsages = ctx.usages.usages;
  yield;
  for (const u of allUsages) {
    if (u.origin === 'accessory' || u.stripEntryId !== null || u.bridgeId !== null) continue;
    const list = usagesOf.get(u.deviceId);
    if (list === undefined) usagesOf.set(u.deviceId, [u]);
    else list.push(u);
  }

  const kindOf = (d: Device): DeviceListEntryKind => {
    const strip = state.getStripByDevice(d.id);
    if (strip !== undefined) return strip.kind;
    return state.getCableByDevice(d.id) === undefined ? 'device' : 'cable';
  };

  const rows: DeviceListRow[] = [];
  for (const device of state.devices.values()) {
    if (only !== null && !only.has(device.id)) continue;
    yield;
    const rel = structureOfDevice(device);
    const quantities = new Map<EntityId, bigint>();
    for (const u of usagesOf.get(device.id) ?? []) {
      quantities.set(u.articleId, (quantities.get(u.articleId) ?? 0n) + BigInt(u.quantity));
    }
    const articles: string[] = [];
    const manufacturers: string[] = [];
    for (const [articleId, quantity] of quantities) {
      const article = state.articles.get(articleId);
      if (article === undefined) continue;
      articles.push(
        quantity === 1000n
          ? article.orderNumber
          : `${formatScaled(Number(quantity), 1000, ',')} x ${article.orderNumber}`,
      );
      manufacturers.push(article.manufacturer);
    }
    const pathObjectId = ctx.links === true ? r.deviceObjectId(device) : undefined;
    rows.push({
      deviceId: device.id,
      entryKind: kindOf(device),
      designation: r.deviceText(device),
      functionDesignation: r.functionText(device.functionNodeId),
      locationDesignation: r.locationText(device.locationNodeId),
      description: device.description,
      pathReference: r.devicePath(device, rel),
      ...(pathObjectId === undefined ? {} : { pathObjectId }),
      articles,
      manufacturers: [...new Set(manufacturers)],
      technicalData: device.properties['technicalData'] ?? '',
      remark: device.properties['remark'] ?? '',
    });
  }
  const sorted = yield* sortSteps(
    rows,
    (a, b) =>
      naturalCompareDesignation(a.designation, b.designation) ||
      (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0),
  );

  const warnings: ReportWarning[] = [];
  const count = new Map<string, number>();
  for (const row of sorted) {
    if (row.designation !== '') count.set(row.designation, (count.get(row.designation) ?? 0) + 1);
  }
  const reported = new Set<string>();
  let missing = false;
  for (const row of sorted) {
    if (row.designation === '') {
      if (!missing) {
        missing = true;
        const w: BomReportWarning = {
          messageKey: 'warnings.deviceWithoutDesignation',
          params: {},
          groupKey: row.locationDesignation,
        };
        warnings.push(w);
      }
    } else if ((count.get(row.designation) ?? 0) > 1 && !reported.has(row.designation)) {
      reported.add(row.designation);
      const w: BomReportWarning = {
        messageKey: 'warnings.duplicateDesignation',
        params: { designation: row.designation },
        groupKey: row.locationDesignation,
      };
      warnings.push(w);
    }
  }
  return { kind: 'deviceList', rows: sorted, warnings };
}

export const buildDeviceList: BuildDeviceList = (ctx, filter) =>
  drain(deviceListSteps(ctx, filter));
