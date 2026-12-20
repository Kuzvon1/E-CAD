import type { DocumentState } from './commands';
import type { PageFormatId, PageOrientation } from './document';
import type { EcadResult } from './errors';
import type { Point } from './geometry';
import type { SymbolDefinition, SymbolRotation } from './symbol';
import type {
  CrossSection,
  JunctionStyle,
  PotentialType,
  WireColor,
  WireDirection,
} from './wiring';

/**
 * Format der Testschaltungen für die M3-Abnahme (docs/adr/0020-netzliste-format-und-golden-tests.md).
 * Nur für Tests und E2E-Fixtures, kein Produktformat. Dateien in packages/core/test/fixtures/circuits:
 * - `<name>.devices.json` (M2, unverändert): Betriebsmittel, Symbol-`ref`s, erwartete Netze.
 * - `<name>.schematic.json` (M3, `CircuitSchematicFixture`, standards-expert): Seiten und Leitungen.
 * - `<name>.netlist.json` (M3, `NetlistFile` kanonisch, standards-expert, VON HAND): erwartete Netzliste.
 *
 * Verweise in der Beschreibung:
 * - Anschluss: `<ref>:<Anschlussbezeichnung>` wie in `*.devices.json`, z. B. `K1.main:2` (Bezeichnung =
 *   `defaultName` des Symbols bzw. Überschreibung aus `connectionNames`).
 * - Knoten/Verbinder: ihre `ref` aus dieser Datei (z. B. `J1`, `P-L1`, `X-C2`).
 * - Freies Ende: `@x,y` in 1/100 mm.
 */
export interface CircuitSchematicFixture {
  readonly name: string;
  /** Seiten in Reihenfolge; Nummer 1..n, ohne Struktur (wie M2-Fixture). */
  readonly pages: readonly {
    readonly ref: string;
    readonly title: string;
    readonly format: PageFormatId;
    readonly orientation: PageOrientation;
  }[];
  /** Lage je Symbol-`ref` aus `*.devices.json` (jede `ref` genau einmal). */
  readonly placements: readonly {
    readonly ref: string;
    readonly page: string;
    readonly position: Point;
    readonly rotation: SymbolRotation;
    readonly mirrored: boolean;
    /** Abweichende Anschlussbezeichnungen (Anschluss-ID → Name), selten nötig. */
    readonly connectionNames?: Readonly<Record<string, string>>;
  }[];
  readonly potentials: readonly {
    readonly name: string;
    readonly type: PotentialType;
    readonly defaultColor: WireColor | null;
  }[];
  readonly junctions: readonly {
    readonly ref: string;
    readonly page: string;
    readonly position: Point;
    readonly style: JunctionStyle;
  }[];
  readonly potentialConnectors: readonly {
    readonly ref: string;
    readonly page: string;
    readonly position: Point;
    readonly direction: WireDirection;
    /** Name einer Potenzialdefinition aus `potentials`. */
    readonly potential: string;
  }[];
  readonly continuations: readonly {
    readonly ref: string;
    readonly page: string;
    readonly position: Point;
    readonly direction: WireDirection;
    readonly name: string;
  }[];
  readonly wires: readonly {
    readonly page: string;
    readonly from: string;
    readonly to: string;
    /** Innere Knickpunkte; leer = gerade Verbindung (Anker müssen dann auf einer Achse liegen). */
    readonly vertices: readonly Point[];
    readonly number?: string;
    readonly color?: WireColor | null;
    readonly crossSection?: CrossSection | null;
  }[];
}

/**
 * core test-support `buildCircuitDocument` (T3): baut aus Gerätebeschreibung, Schaltplanbeschreibung und
 * Symbolquelle einen gültigen Zustand über EIN ChangeSet (Leitungen direkt, ohne Routing), mit
 * deterministischem ID-Erzeuger. Fehler (unbekannte ref, Anschluss, Seite) → `VALIDATION_FAILED`
 * mit `detail`. Die Gerätebeschreibung ist das M2-Format (`devices`, `nets`).
 */
export type BuildCircuitDocument = (input: {
  readonly devices: unknown;
  readonly schematic: CircuitSchematicFixture;
  /** Symbol nach Schlüssel (Tests: aus `@ecad/symbols` builtinLibrary). */
  readonly symbolByKey: (key: string) => SymbolDefinition | undefined;
  readonly libraryId: string;
  readonly libraryVersion: string;
  readonly connectionGrid: number;
}) => EcadResult<DocumentState>;
