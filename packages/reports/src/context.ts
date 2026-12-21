import {
  computeConnections,
  computeConnectivity,
  createDeviceDesignationFormatter,
  resolveArticleUsages,
} from '@ecad/core';
import type {
  ArticleUsageModel,
  ConnectivityModel,
  DerivedConnectionModel,
  DocumentState,
  ReportBuildContext,
} from '@ecad/core';

/**
 * Baut den `ReportBuildContext` aus einem Zustand: Netze (`computeConnectivity`, falls nicht übergeben),
 * Verbindungen (`computeConnections`) und Kennzeichen-Formatierer. Für Aufrufer ohne eigene Engine
 * (Berichtsfenster, Export, Tests).
 *
 * Netze und Verbindungen sind teuer und werden erst beim ersten Zugriff berechnet (nur Klemmenplan,
 * Kabelplan und Verbindungsliste brauchen sie). Kontext darum nicht per Spread (`{ ...ctx }`) kopieren,
 * sondern mit `extendBuildContext` erweitern.
 */
export function createReportBuildContext(
  state: DocumentState,
  connectivity?: ConnectivityModel,
): ReportBuildContext {
  let model = connectivity;
  let connections: DerivedConnectionModel | undefined;
  return {
    state,
    get connectivity() {
      return (model ??= computeConnectivity(state));
    },
    get connections() {
      return (connections ??= computeConnections(state, this.connectivity));
    },
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  };
}

/** Kontext um Felder ergänzen, ohne die verzögerten Werte von `base` schon zu berechnen. */
export function extendBuildContext<B extends object, E extends object>(
  base: B,
  extension: E,
): Omit<B, keyof E> & E {
  return Object.defineProperties(
    {},
    {
      ...Object.getOwnPropertyDescriptors(base),
      ...Object.getOwnPropertyDescriptors(extension),
    },
  ) as Omit<B, keyof E> & E;
}

/**
 * Artikelverwendungen einer Variante, aufgelöst erst beim ersten Zugriff auf `usages`/`warnings` (nur
 * Stückliste und Betriebsmittelliste brauchen sie). `resolve` erlaubt, ein früheres Ergebnis wiederzuverwenden.
 */
export function lazyArticleUsages(
  state: DocumentState,
  variant: string,
  resolve: () => ArticleUsageModel = () => resolveArticleUsages(state, { variant }),
): ArticleUsageModel {
  let model: ArticleUsageModel | undefined;
  const get = (): ArticleUsageModel => (model ??= resolve());
  return {
    variant,
    get usages() {
      return get().usages;
    },
    get warnings() {
      return get().warnings;
    },
  };
}
