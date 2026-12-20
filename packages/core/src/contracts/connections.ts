import type { DocumentState } from './commands';
import type { ConnectivityModel, PinRef } from './connectivity';
import type { EntityId } from './document';
import type { CrossSection, WireColor } from './wiring';

/**
 * Punkt-zu-Punkt-Verbindungen (M5). Entscheidung: docs/adr/0030-verbindungen-ableiten.md.
 *
 * Ein Netz (connectivity.ts) sagt nur, WAS galvanisch zusammenhängt. Klemmenplan, Kabelplan und
 * Verbindungsliste brauchen, WER mit WEM verdrahtet ist („von – nach“). Diese Verbindungen werden aus den
 * gezeichneten Leitungen abgeleitet, nie gespeichert:
 *
 * 1. **Leitungskomponente**: Leitungen, die über Knoten (`junction`) und gepaarte Unterbrechungsstellen
 *    (gleiche Bezeichnung, auch seitenübergreifend) zusammenhängen. Symbolanschlüsse, Potenzialverbinder
 *    und freie Enden sind ENDPUNKTE, keine Durchgänge. Symbolinterne Brücken und Leistenzuordnungen
 *    verbinden KEINE Komponenten (sie sind Teil des Betriebsmittels, keine Verdrahtung).
 * 2. **Endpunkte einer Komponente**: Anschlüsse (`pin`), Potenzialverbinder (`potential`), offene Enden
 *    (`open`: freies Leitungsende oder ungepaarte Unterbrechungsstelle).
 *    - 2 Endpunkte → eine Verbindung.
 *    - mehr als 2 → Kette in Tiefensuche-Reihenfolge über den gezeichneten Leitungsbaum, Start am
 *      kleinsten Endpunkt (Schlüssel siehe `ConnectionEndpointKey`), Nachbarn je Knoten in Schlüsselreihenfolge;
 *      aufeinanderfolgende Endpunkte der Vorordnung bilden je eine Verbindung (Verdrahtung „von Klemme zu
 *      Klemme“). Leitungen, die einen Kreis schließen, werden übersprungen und als `meshWireIds` gemeldet.
 *    - 1 Endpunkt → keine Verbindung (Komponente nur gemeldet, `danglingComponents`).
 * 3. **Brücken** (`TerminalBridge`) erzeugen je benachbartem Paar der Brücke (in Leistenreihenfolge) eine
 *    Verbindung der Art `bridge` zwischen den Klemmen (Endpunkt = erster zugeordneter Anschluss der Klemme
 *    auf der Ebene bzw. `stripPin`, wenn die Klemme keine Darstellung hat).
 * 4. **Attribute**: Nummer, Farbe, Querschnitt = erster nicht leerer Wert der Pfadleitungen in Pfadreihenfolge;
 *    Farbe/Querschnitt sonst aus der Ader. Kabelader: die eine Ader der Pfadleitungen (mehrere verschiedene
 *    → `coreConflict`, erste gewinnt).
 * 5. **Richtung** („von“/„nach“): `from` ist der Endpunkt mit dem kleineren `ConnectionEndpointKey`
 *    (natürliche Sortierung des formatierten Texts), Potenzialverbinder und offene Enden immer `to`.
 *    Klemmen- und Kabelplan drehen bei Bedarf selbst (Seiten intern/extern bzw. Kabelseiten, ADR 0030).
 *
 * Rein, deterministisch, unabhängig von IDs außer zur Auflösung. Berechnet auf Anforderung (Berichte,
 * Regelprüfung), keine inkrementelle Engine in M5.
 */

/** Endpunkt einer Verbindung. */
export type ConnectionEndpoint =
  | { readonly type: 'pin'; readonly pin: PinRef }
  /** Klemme/Pin ohne Darstellung (nur bei Brücken). */
  | { readonly type: 'stripPin'; readonly entryId: EntityId; readonly level: number }
  | { readonly type: 'potential'; readonly connectorId: EntityId; readonly potentialId: EntityId }
  | {
      readonly type: 'open';
      /** Leitung mit freiem Ende bzw. ungepaarte Unterbrechungsstelle. */
      readonly objectId: EntityId;
    };

/**
 * Sortierschlüssel eines Endpunkts (core `connectionEndpointKey`): formatierter Text wie im Bericht,
 * natürlich sortiert – `pin`: Kennzeichen `full` + `:` + Anschlussbezeichnung (bei Leistenanschlüssen die
 * Klemmenreferenz `-X1:5.2`); `potential`: `~` + Potenzialname; `open`: `~~` + Seitenkennzeichnung.
 */
export type ConnectionEndpointKey = (state: DocumentState, endpoint: ConnectionEndpoint) => string;

export const DerivedConnectionKinds = ['wire', 'bridge'] as const;
export type DerivedConnectionKind = (typeof DerivedConnectionKinds)[number];

export interface DerivedConnection {
  /** Position in `DerivedConnectionModel.connections` (nicht stabil über Änderungen). */
  readonly index: number;
  readonly kind: DerivedConnectionKind;
  readonly from: ConnectionEndpoint;
  readonly to: ConnectionEndpoint;
  /** Leitungen des Pfads zwischen `from` und `to` in Pfadreihenfolge (leer bei `bridge`). */
  readonly wireIds: readonly EntityId[];
  /** Nur bei `bridge`. */
  readonly bridgeId: EntityId | null;
  /** Leitungsnummer ('' = keine). */
  readonly number: string;
  readonly color: WireColor | null;
  readonly crossSection: CrossSection | null;
  /** Kabelader, über die die Verbindung läuft, oder `null`. */
  readonly cableCoreId: EntityId | null;
  /** Index des Netzes in `ConnectivityModel.nets`; `-1` = kein Netz (Brücke, deren beide Klemmen keine Darstellung haben). */
  readonly netIndex: number;
  /** Seiten der Pfadleitungen in Seitenbaum-Reihenfolge (bei `bridge`: Seiten der Klemmendarstellungen). */
  readonly pageIds: readonly EntityId[];
}

export interface DerivedConnectionModel {
  readonly revision: number;
  /**
   * Sortiert nach (Seite der ersten Pfadleitung in Seitenbaum-Reihenfolge, Schlüssel `from`, Schlüssel
   * `to`); Brücken nach den Leitungsverbindungen, sortiert nach Leiste, Ebene, Position.
   */
  readonly connections: readonly DerivedConnection[];
  /** Verbindungs-Indizes an einem Symbolanschluss. */
  connectionsOfPin(objectId: EntityId, connectionId: string): readonly number[];
  /** Verbindungs-Indizes an einer Klemme/einem Pin (alle Darstellungen und Brücken), Ebene 1..n. */
  connectionsOfStripPin(entryId: EntityId, level: number): readonly number[];
  /** Verbindungs-Indizes über eine Ader. */
  connectionsOfCore(coreId: EntityId): readonly number[];
  /** Leitungen mit verschiedenen Adern in einem Pfad (Regel `cable.coreConflict`). */
  readonly coreConflicts: readonly {
    readonly connectionIndex: number;
    readonly coreIds: readonly EntityId[];
  }[];
  /** Kreisschließende Leitungen (nicht Teil einer Verbindung). */
  readonly meshWireIds: readonly EntityId[];
  /** Leitungskomponenten mit nur einem Endpunkt (z. B. Stichleitung ohne Ziel), je Liste ihrer Leitungen. */
  readonly danglingComponents: readonly (readonly EntityId[])[];
}

/** core `computeConnections` (Aufgabe T4): rein; nutzt das Netz nur für `netIndex`. */
export type ComputeConnections = (
  state: DocumentState,
  connectivity: ConnectivityModel,
) => DerivedConnectionModel;

export const ConnectionPerformanceBudget = {
  /** `computeConnections` für 100 Seiten × 100 Leitungen × 50 Symbole (Benchmark wie Netze), Median. */
  fullComputeMs: 150,
} as const;
