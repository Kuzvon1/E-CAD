import {
  computeConnections,
  computeConnectivity,
  computePlcAssignments,
  createDeviceDesignationFormatter,
  resolveArticleUsages,
} from '@ecad/core';
import type {
  ArticleUsageModel,
  ConnectivityModel,
  DerivedConnectionModel,
  DocumentState,
  PlcAssignmentModel,
  PlcReportBuildContext,
  ReportBuildContext,
} from '@ecad/core';

/**
 * Baut den `ReportBuildContext` aus einem Zustand: Netze (`computeConnectivity`, falls nicht übergeben),
 * Verbindungen (`computeConnections`) und Kennzeichen-Formatierer. Für Aufrufer ohne eigene Engine
 * (Berichtsfenster, Export, Tests).
 *
 * Netze, Verbindungen und SPS-Belegung sind teuer und werden erst beim ersten Zugriff berechnet (nur
 * Klemmenplan, Kabelplan, Verbindungsliste und die SPS-Berichte brauchen sie). Kontext darum nicht per Spread (`{ ...ctx }`) kopieren,
 * sondern mit `extendBuildContext` erweitern.
 */
export function createReportBuildContext(
  state: DocumentState,
  connectivity?: ConnectivityModel,
): PlcReportBuildContext {
  let model = connectivity;
  let connections: DerivedConnectionModel | undefined;
  let plc: PlcAssignmentModel | undefined;
  return {
    state,
    get connectivity() {
      return (model ??= computeConnectivity(state));
    },
    get connections() {
      return (connections ??= computeConnections(state, this.connectivity));
    },
    get plc() {
      return (plc ??= computePlcAssignments(state, this.connectivity));
    },
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  };
}

/**
 * Kontext, der `plc` liefert: `base`, falls er das schon kann (ohne die Belegung zu berechnen), sonst um die
 * verzögert berechnete Belegung erweitert. Für Aufrufer, die ihren Kontext selbst zusammensetzen.
 */
export function withPlcAssignments<B extends ReportBuildContext>(
  base: B,
): B & PlcReportBuildContext {
  if ('plc' in base) return base as B & PlcReportBuildContext;
  let plc: PlcAssignmentModel | undefined;
  const extension = {
    get plc() {
      return (plc ??= computePlcAssignments(base.state, base.connectivity));
    },
  };
  return extendBuildContext(base, extension) as unknown as B & PlcReportBuildContext;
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
