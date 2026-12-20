import type { ChangeSet } from './changes';
import type { DocumentState } from './commands';
import type { DeviceDesignationFormatter } from './device';
import type { EntityId } from './document';
import type { EcadResult } from './errors';
import type { CrossSection, WireColor } from './wiring';

/**
 * Netze, Potenziale und Netzliste (M3). Entscheidungen: docs/adr/0019-netz-und-potenzialberechnung.md,
 * docs/adr/0020-netzliste-format-und-golden-tests.md.
 *
 * Begriffe:
 * - **Anschluss (Pin)**: (Symbolinstanz, Anschluss-ID). Jeder Anschluss liegt in höchstens einem Netz.
 * - **Netz**: Zusammenhangskomponente über Leitungen, Knoten, Verbinder, gleichnamige
 *   Unterbrechungsstellen, gleiche Potenzialdefinition und galvanische Brücken im Symbol
 *   (`bridgedConnections`). Ein Netz zählt nur, wenn es mindestens eine Leitung oder einen Verbinder
 *   enthält; Anschlüsse ohne jede Verbindung sind „offen“ (`ConnectivityModel.unconnectedPins`).
 * - **Potenzial**: Potenzialdefinitionen eines Netzes direkt (über Potenzialverbinder) und
 *   weitergegeben über Potenzialdurchgänge der Symbole (`potentialPaths`, z. B. Schaltglieder,
 *   Sicherungen). Zwei direkte Potenzialdefinitionen in einem Netz = Kurzschluss.
 *
 * Alles hier ist abgeleitet (rein, deterministisch, nie gespeichert) und läuft im Renderer neben dem
 * Editor; ein Worker ist später möglich, weil alle Eingaben strukturiert klonbar sind.
 */

// ---------------------------------------------------------------------------
// Verbindungsmodell im Speicher
// ---------------------------------------------------------------------------

export interface PinRef {
  /** `SymbolInstanceObject.id`. */
  readonly objectId: EntityId;
  readonly connectionId: string;
}

/**
 * Woher der Netzname stammt (Priorität in dieser Reihenfolge):
 * 1. `potential`: Name der Potenzialdefinition; bei mehreren (Kurzschluss) alle Namen natürlich
 *    sortiert, verbunden mit ` | `.
 * 2. `continuation`: kleinste Bezeichnung (natürliche Sortierung) der Unterbrechungsstellen im Netz.
 * 3. `derived`: `~` + kleinster Knotenschlüssel der Netzliste (z. B. `~-F1:2`), ohne Anschlüsse
 *    `~` + Seitenkennzeichnung + `@x,y` des kleinsten Leitungsendes.
 * Leitungsnummern beeinflussen den Netznamen nicht (sonst änderte Nummerieren die Netzliste).
 */
export const NetNameSources = ['potential', 'continuation', 'derived'] as const;
export type NetNameSource = (typeof NetNameSources)[number];

export interface Net {
  /** Laufende Nummer in dieser Berechnung (0..n-1, Reihenfolge = `nets`). Nicht stabil über Änderungen. */
  readonly index: number;
  readonly name: string;
  readonly nameSource: NetNameSource;
  /** Nach (Objekt-ID, Anschluss-ID) sortiert. */
  readonly pins: readonly PinRef[];
  readonly wireIds: readonly EntityId[];
  readonly junctionIds: readonly EntityId[];
  /** Potenzialverbinder und Unterbrechungsstellen. */
  readonly connectorIds: readonly EntityId[];
  /** Direkt über Potenzialverbinder festgelegte Potenziale (≥ 2 → Kurzschluss). */
  readonly potentialIds: readonly EntityId[];
  /** Zusätzlich über Potenzialdurchgänge erreichte Potenziale (ohne die direkten). */
  readonly propagatedPotentialIds: readonly EntityId[];
  /** Seiten, auf denen das Netz vorkommt, in Seitenbaum-Reihenfolge. */
  readonly pageIds: readonly EntityId[];
}

export interface ConnectivityModel {
  /** Revision des Zustands, aus dem berechnet wurde. */
  readonly revision: number;
  /** Nach Name (natürliche Sortierung), bei Gleichstand nach kleinstem Knotenschlüssel. */
  readonly nets: readonly Net[];
  /** Anschlüsse ohne Netz (offen), nach (Seite, Objekt-ID, Anschluss-ID). */
  readonly unconnectedPins: readonly PinRef[];
  netOfPin(objectId: EntityId, connectionId: string): Net | undefined;
  /** Netz einer Leitung, eines Knotens oder Verbinders. */
  netOfObject(objectId: EntityId): Net | undefined;
}

/** Vollständige Berechnung (core `computeConnectivity`). Laufzeit O(n·α(n)) über Union-Find. */
export type ComputeConnectivity = (state: DocumentState) => ConnectivityModel;

/**
 * Inkrementelle Hülle (core `createConnectivityEngine`): hält je Seite ein lokales Teilergebnis
 * (Komponenten innerhalb der Seite) und verwirft nur die Seiten, die `delta` betrifft; die
 * seitenübergreifende Zusammenführung über Namen läuft jedes Mal (billig). Ergebnis MUSS gleich
 * `computeConnectivity(state)` sein (Property-Test). Abfrage ist faul: `get()` rechnet bei Bedarf.
 * Änderungen an Projektsymbolen oder Potenzialdefinitionen verwerfen alle betroffenen Seiten.
 */
export interface ConnectivityEngine {
  update(state: DocumentState, delta: ChangeSet | null): void;
  get(): ConnectivityModel;
}

export type ConnectivityEngineFactory = (state: DocumentState) => ConnectivityEngine;

export const ConnectivityPerformanceBudget = {
  /** `computeConnectivity` für 100 Seiten × 100 Leitungen × 50 Symbole (Benchmark), Median. */
  fullComputeMs: 150,
  /** `engine.get()` nach Änderung einer Leitung auf einer dieser Seiten, Median. */
  incrementalMs: 10,
} as const;

// ---------------------------------------------------------------------------
// Netzliste als Datei (stabiles JSON-Format, Golden-Tests, Export)
// ---------------------------------------------------------------------------

export const NetlistFormat = {
  id: 'ecad-studio.netlist',
  version: 1,
  fileExtension: 'ecadnet.json',
} as const;

/**
 * Knoten der Netzliste (Symbolanschluss). Enthält KEINE IDs, damit die Datei über Speichern/Laden,
 * Kopieren und ID-Erzeuger hinweg gleich bleibt.
 * - `device`: vollständiges Kennzeichen (`DeviceDesignationFormatter`, Modus `full`), z. B. `=A1+S1-K1`
 *   bzw. `-K1` ohne Struktur; `null` bei Symbolen ohne Betriebsmittel (Erde, Grafik).
 * - `connection`: aufgelöste Anschlussbezeichnung (Instanz-Überschreibung, sonst `defaultName`);
 *   ist sie leer: `#` + Anschluss-ID.
 * - `symbol`: Symbolschlüssel des Projektsymbols (z. B. `contact.no`).
 * - `page`: Seitenkennzeichnung (rules/ `formatPageDesignation`).
 * - `position`: nur bei `device = null` (sonst weggelassen): Anschlusspunkt in 1/100 mm.
 * - `occurrence`: nur wenn (device, connection) im Projekt mehrfach vorkommt (z. B. zwei Kontakte mit
 *   gleicher Bezeichnung): 1, 2, … in Seitenbaum-Reihenfolge, dann y, dann x. Die Regelprüfung meldet das
 *   zusätzlich (`device.duplicateConnectionName`).
 */
export interface NetlistNode {
  readonly device: string | null;
  readonly connection: string;
  readonly symbol: string;
  readonly page: string;
  readonly position?: { readonly x: number; readonly y: number };
  readonly occurrence?: number;
}

/** Namensgebendes Objekt im Netz (ohne IDs). */
export interface NetlistLink {
  readonly type: 'potentialConnector' | 'continuation';
  /** Potenzialname bzw. Bezeichnung der Unterbrechungsstelle. */
  readonly name: string;
  readonly page: string;
}

/** Leitung im Netz (ohne Koordinaten, damit reines Verschieben die Netzliste nicht ändert). */
export interface NetlistWire {
  readonly page: string;
  readonly number: string;
  readonly color: WireColor | null;
  readonly crossSection: CrossSection | null;
}

export interface NetlistNet {
  readonly name: string;
  readonly nameSource: NetNameSource;
  /** Namen der direkten Potenzialdefinitionen, natürlich sortiert. */
  readonly potentials: readonly string[];
  /** Namen der weitergegebenen Potenziale (ohne direkte), natürlich sortiert. */
  readonly propagatedPotentials: readonly string[];
  readonly nodes: readonly NetlistNode[];
  readonly links: readonly NetlistLink[];
  readonly wires: readonly NetlistWire[];
}

/**
 * Netzliste (`*.ecadnet.json`). Kanonische Serialisierung (`SerializeNetlist`):
 * - Objektschlüssel alphabetisch sortiert, 2 Leerzeichen Einrückung, `\n`, abschließender Zeilenumbruch.
 * - Keine Zeitstempel, keine App-Version, keine IDs.
 * - `nets` nach `name` (natürliche Sortierung, Zahlen numerisch: `C2` vor `C10`), dann erster Knoten.
 * - `nodes` nach (device mit `null` zuletzt, connection natürlich, page, symbol, occurrence, position).
 * - `links` nach (type, name, page); `wires` nach (page, number, color, crossSection; `null` zuletzt).
 * - `unconnected`: offene Anschlüsse, sortiert wie `nodes`.
 * Gleicher Zustand → bytegleiche Datei. Golden-Dateien: packages/core/test/fixtures/circuits/*.netlist.json.
 */
export interface NetlistFile {
  readonly format: typeof NetlistFormat.id;
  readonly formatVersion: number;
  readonly nets: readonly NetlistNet[];
  readonly unconnected: readonly NetlistNode[];
}

export interface BuildNetlistContext {
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel;
  /** An den Zustand gebundener Formatierer (core `createDeviceDesignationFormatter`). */
  readonly formatDevice: DeviceDesignationFormatter;
}

/** core `buildNetlist`: rein, deterministisch. */
export type BuildNetlist = (context: BuildNetlistContext) => NetlistFile;

/** core `serializeNetlist`: kanonisches JSON (siehe `NetlistFile`). */
export type SerializeNetlist = (file: NetlistFile) => string;

export const NetlistLimits = {
  /** Obergrenze für Export über IPC (Bytes der Serialisierung). */
  fileMaxBytes: 64 * 1024 * 1024,
  maxNets: 500_000,
} as const;

/** core `validateNetlistFile`: Format-ID, Version, Struktur, Limits (für den Export in Main). Fehler → `VALIDATION_FAILED`. */
export type ValidateNetlistFile = (raw: unknown) => EcadResult<NetlistFile>;
