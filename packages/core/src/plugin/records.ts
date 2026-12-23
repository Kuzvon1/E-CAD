/**
 * Contract `QueryPluginRecords` (ADR 0069): flache Kopien statt Modellentitäten. Reihenfolge stabil (Seitenbaum,
 * Betriebsmittel nach Kennzeichen), damit `offset`/`limit` blättern können.
 */
import { resolveArticleUsages } from '../articles/resolve';
import { computeConnections } from '../connections/compute';
import { computeConnectivity } from '../connectivity/compute';
import type { DocumentState } from '../contracts/commands';
import type { ConnectionEndpoint } from '../contracts/connections';
import { QuantityScale } from '../contracts/articles';
import type { SymbolInstanceObject } from '../contracts/device';
import type { Device } from '../contracts/device';
import type { EntityId, PageObject } from '../contracts/document';
import type { QueryPluginRecords } from '../contracts/plugin';
import type {
  PluginConnection,
  PluginDevice,
  PluginPage,
  PluginRecordKind,
  PluginRecords,
  PluginText,
  PluginWire,
} from '../contracts/pluginApi';
import {
  createDeviceDesignationFormatter,
  naturalCompareDesignation,
} from '../rules/deviceDesignation';
import { isElectricalPage } from '../rules/discipline';
import { formatPageDesignationForNetlist } from '../rules/netlistPage';
import { formatStripPinReference } from '../terminalCable/queries';
import { getOrderedPages } from '../titleblock/pageOrder';

/** Alle Treffer als IDs oder Vorstufen; `record` baut nur die angefragten. */
interface Source<T, R> {
  readonly items: readonly T[];
  record(item: T): R;
}

const slice = <T, R>(source: Source<T, R>, offset: number, limit: number) => ({
  total: source.items.length,
  records: source.items.slice(offset, offset + limit).map((item) => source.record(item)),
});

const crossSectionMm2 = (value: number | null): number | null =>
  value === null ? null : value / 1_000;

function objectsInPageOrder<K extends PageObject['kind']>(
  state: DocumentState,
  kind: K,
): Extract<PageObject, { kind: K }>[] {
  const out: Extract<PageObject, { kind: K }>[] = [];
  for (const page of getOrderedPages(state)) {
    for (const id of state.getPageObjectIds(page.id)) {
      const o = state.pageObjects.get(id);
      if (o?.kind === kind) out.push(o as Extract<PageObject, { kind: K }>);
    }
  }
  return out;
}

const designationFormatter = (state: DocumentState): ((d: Device) => string) => {
  const format = createDeviceDesignationFormatter(
    state.structureNodes,
    state.settings.designationStyle,
    'full',
  );
  return (d) => format(d, { mode: 'full' });
};

function pageSource(state: DocumentState): Source<EntityId, PluginPage> {
  return {
    items: getOrderedPages(state).map((p) => p.id),
    record(id) {
      const page = state.pages.get(id);
      return {
        id,
        designation: formatPageDesignationForNetlist(state, id),
        kind: page?.kind ?? '',
        title: page?.title ?? '',
      };
    },
  };
}

function deviceSource(
  state: DocumentState,
): Source<{ readonly d: Device; readonly text: string }, PluginDevice> {
  const format = designationFormatter(state);
  const items = [...state.devices.values()]
    .map((d) => ({ d, text: format(d) }))
    .sort(
      (a, b) =>
        naturalCompareDesignation(a.text, b.text) ||
        (a.d.id < b.d.id ? -1 : a.d.id > b.d.id ? 1 : 0),
    );
  const rank = new Map(getOrderedPages(state).map((p, i) => [p.id, i]));
  let usages: Map<EntityId, Map<EntityId, number>> | undefined;
  const none: ReadonlyMap<EntityId, number> = new Map();
  const usagesOf = (deviceId: EntityId): ReadonlyMap<EntityId, number> => {
    if (usages === undefined) {
      usages = new Map();
      for (const u of resolveArticleUsages(state).usages) {
        let byArticle = usages.get(u.deviceId);
        if (byArticle === undefined)
          usages.set(u.deviceId, (byArticle = new Map<EntityId, number>()));
        byArticle.set(u.articleId, (byArticle.get(u.articleId) ?? 0) + u.quantity);
      }
    }
    return usages.get(deviceId) ?? none;
  };

  /** Darstellungen: Hauptdarstellung zuerst, dann elektrische Seiten, dann Seitenbaum. */
  const representations = (d: Device): PageObject[] => {
    const ids = new Set<EntityId>(state.getDeviceObjectIds(d.id));
    const strip = state.getStripByDevice(d.id);
    if (strip !== undefined) {
      for (const entryId of state.getStripEntryIds(strip.id)) {
        for (const u of state.getStripEntryUsage(entryId)) ids.add(u.objectId);
      }
    }
    const isMain = (o: PageObject): number => (o.kind === 'symbol' && o.role === 'main' ? 0 : 1);
    const order = (o: PageObject): [number, number, number] => [
      isMain(o),
      isElectricalPage(state, o.pageId) ? 0 : 1,
      rank.get(o.pageId) ?? 0,
    ];
    return [...ids]
      .flatMap((id) => state.pageObjects.get(id) ?? [])
      .map((o) => ({ o, key: order(o) }))
      .sort(
        (a, b) =>
          a.key[0] - b.key[0] ||
          a.key[1] - b.key[1] ||
          a.key[2] - b.key[2] ||
          (a.o.id < b.o.id ? -1 : 1),
      )
      .map((x) => x.o);
  };

  return {
    items,
    record({ d, text }) {
      const objects = representations(d);
      // Ohne Hauptdarstellung die erste Darstellung (elektrische zuerst).
      const main = objects.find((o): o is SymbolInstanceObject => o.kind === 'symbol');
      const symbol = main === undefined ? undefined : state.projectSymbols.get(main.symbolId);
      return {
        id: d.id,
        designation: text,
        productCode: d.productCode,
        description: d.description,
        properties: { ...d.properties },
        functionKind: symbol?.definition.functionKind ?? '',
        pageIds: [...new Set(objects.map((o) => o.pageId))],
        articles: [...usagesOf(d.id)].flatMap(([articleId, quantity]) => {
          const a = state.articles.get(articleId);
          return a === undefined
            ? []
            : [
                {
                  manufacturer: a.manufacturer,
                  orderNumber: a.orderNumber,
                  description: a.description,
                  quantity: quantity / QuantityScale,
                },
              ];
        }),
      };
    },
  };
}

function wireSource(state: DocumentState) {
  const items = objectsInPageOrder(state, 'wire');
  const connectivity = computeConnectivity(state);
  const source: Source<(typeof items)[number], PluginWire> = {
    items,
    record: (w) => ({
      id: w.id,
      pageId: w.pageId,
      electrical: isElectricalPage(state, w.pageId),
      number: w.attributes.number,
      crossSection: crossSectionMm2(w.attributes.crossSection),
      color: w.attributes.color,
      net: connectivity.netOfObject(w.id)?.name ?? '',
    }),
  };
  return source;
}

function textSource(state: DocumentState) {
  const items = objectsInPageOrder(state, 'text');
  const source: Source<(typeof items)[number], PluginText> = {
    items,
    record: (t) => ({
      id: t.id,
      pageId: t.pageId,
      content: t.content,
      position: { x: t.position.x, y: t.position.y },
    }),
  };
  return source;
}

function connectionSource(state: DocumentState) {
  const model = computeConnections(state, computeConnectivity(state));
  const format = designationFormatter(state);
  const devices = new Map<EntityId, string>();
  const device = (id: EntityId | null | undefined): string => {
    const d = id === null || id === undefined ? undefined : state.devices.get(id);
    if (d === undefined) return '';
    let text = devices.get(d.id);
    if (text === undefined) devices.set(d.id, (text = format(d)));
    return text;
  };
  const full = { mode: 'full' } as const;

  /** Wie in der Verbindungsliste, Kennzeichen immer vollständig; offenes Ende ''. */
  const endpoint = (e: ConnectionEndpoint): string => {
    switch (e.type) {
      case 'potential':
        return state.potentials.get(e.potentialId)?.name ?? '';
      case 'open':
        return '';
      case 'stripPin':
        return formatStripPinReference(state, { entryId: e.entryId, level: e.level }, full);
      case 'pin': {
        const o = state.pageObjects.get(e.pin.objectId);
        if (o?.kind !== 'symbol') return '';
        const ref = o.stripAssignments?.[e.pin.connectionId];
        if (ref !== undefined) {
          const text = formatStripPinReference(state, ref, full);
          if (text !== '') return text;
        }
        const def = state.projectSymbols.get(o.symbolId)?.definition;
        const name =
          o.connectionNames[e.pin.connectionId] ??
          def?.connections.find((c) => c.id === e.pin.connectionId)?.defaultName ??
          '';
        const shown = name === '' ? '?' : name;
        return o.deviceId === null ? shown : `${device(o.deviceId)}:${shown}`;
      }
    }
  };

  const cableCore = (coreId: EntityId | null): string => {
    const core = coreId === null ? undefined : state.cableCores.get(coreId);
    if (core === undefined) return '';
    return `${device(state.cables.get(core.cableId)?.deviceId)}:${core.designation}`;
  };

  const source: Source<(typeof model.connections)[number], PluginConnection> = {
    items: model.connections,
    record: (c) => ({
      from: endpoint(c.from),
      to: endpoint(c.to),
      number: c.number,
      crossSection: crossSectionMm2(c.crossSection),
      color: c.color,
      cableCore: cableCore(c.cableCoreId),
      wireIds: [...c.wireIds],
    }),
  };
  return source;
}

const queries: {
  readonly [K in PluginRecordKind]: (
    state: DocumentState,
    offset: number,
    limit: number,
  ) => { total: number; records: PluginRecords[K][] };
} = {
  page: (state, offset, limit) => slice(pageSource(state), offset, limit),
  device: (state, offset, limit) => slice(deviceSource(state), offset, limit),
  wire: (state, offset, limit) => slice(wireSource(state), offset, limit),
  text: (state, offset, limit) => slice(textSource(state), offset, limit),
  connection: (state, offset, limit) => slice(connectionSource(state), offset, limit),
};

export const queryPluginRecords: QueryPluginRecords = <K extends PluginRecordKind>(
  state: DocumentState,
  kind: K,
  options: { readonly offset: number; readonly limit: number; readonly revision: number },
) => ({ revision: options.revision, ...queries[kind](state, options.offset, options.limit) });
