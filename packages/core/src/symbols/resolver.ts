import type { DocumentState } from '../contracts/commands';
import type { DeviceDesignationFormatter, SymbolInstanceObject } from '../contracts/device';
import type { SymbolInstanceLayout } from '../contracts/editing';
import type { TextMetricsProvider } from '../contracts/query';
import { layoutSymbolInstance } from './layout';
import { createStateDesignationFormatter, resolveSymbolTextValues } from './textValues';

/** Liefert die aufgelöste Lage einer Instanz oder `null`, wenn ihr Projektsymbol fehlt. */
export type SymbolLayoutResolver = (instance: SymbolInstanceObject) => SymbolInstanceLayout | null;

interface Entry {
  readonly symbol: unknown;
  readonly device: unknown;
  readonly page: unknown;
  readonly settings: unknown;
  readonly nodes: unknown;
  /** Zugeordnete SPS-Kanäle (ihre Texte stehen am Symbol, auch wenn die Instanz gleich bleibt). */
  readonly channels: readonly unknown[];
  readonly layout: SymbolInstanceLayout;
}

/**
 * Zwischenspeicher für `layoutSymbolInstance` je Instanzobjekt. Ein Eintrag gilt, solange Projektsymbol,
 * Betriebsmittel, Seite, Kennzeichen-Einstellungen und Strukturknoten (Referenzen) unverändert sind.
 * `getState` liefert den jeweils aktuellen Zustand.
 */
export function createSymbolLayoutResolver(
  getState: () => DocumentState,
  metrics: TextMetricsProvider,
  createFormatter: (
    state: DocumentState,
  ) => DeviceDesignationFormatter = createStateDesignationFormatter,
): SymbolLayoutResolver {
  const cache = new WeakMap<SymbolInstanceObject, Entry>();
  let formatterState: DocumentState | null = null;
  let formatter: DeviceDesignationFormatter | null = null;

  return (instance) => {
    const state = getState();
    const symbol = state.projectSymbols.get(instance.symbolId);
    if (symbol === undefined) return null;
    const device = instance.deviceId === null ? undefined : state.devices.get(instance.deviceId);
    const page = state.pages.get(instance.pageId);
    const settings = state.settings;
    const nodes = state.structureNodes;
    const channels = Object.values(instance.channelAssignments ?? {}).map((r) =>
      state.plcChannels.get(r.channelId),
    );
    const hit = cache.get(instance);
    if (
      hit?.symbol === symbol &&
      hit.device === device &&
      hit.page === page &&
      hit.settings === settings &&
      hit.nodes === nodes &&
      hit.channels.every((c, i) => c === channels[i])
    ) {
      return hit.layout;
    }
    if (formatter === null || formatterState !== state) {
      formatter = createFormatter(state);
      formatterState = state;
    }
    const values = resolveSymbolTextValues(state, instance, formatter, page);
    const layout = layoutSymbolInstance(instance, symbol, values, metrics);
    cache.set(instance, { symbol, device, page, settings, nodes, channels, layout });
    return layout;
  };
}
