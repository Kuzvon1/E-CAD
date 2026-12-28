// ECAD Studio plugin API 1.0.0. Generated file, do not edit.
// Plugins are classic scripts: everything here is global, `ecad` included.

/**
 * Schnittstelle für Plugins und Skripte. Entscheidung: docs/adr/0069-plugin-api-und-skripte.md.
 *
 * Diese Datei hat absichtlich KEINE Importe: Aus ihr entsteht `ecad-plugin.d.ts` für Plugin-Autoren. Sie ist damit
 * öffentliche Schnittstelle: ergänzen nur mit neuer Nebenversion, nichts umbenennen oder umdeuten.
 *
 * Maße in 1/100 mm, y nach unten. IDs sind undurchsichtig und gelten nur im offenen Projekt.
 */
interface PluginPoint {
  readonly x: number;
  readonly y: number;
}
interface PluginPage {
  readonly id: string;
  /** z. B. `=A1+S1/3`. */
  readonly designation: string;
  readonly kind: string;
  readonly title: string;
}
interface PluginDevice {
  readonly id: string;
  /** Vollständig, z. B. `=A1+S1-K1`. */
  readonly designation: string;
  readonly productCode: string;
  readonly description: string;
  readonly properties: Readonly<Record<string, string>>;
  /**
   * Funktionsart der Hauptdarstellung, z. B. `contactorCoil`. Ohne Hauptdarstellung die der ersten Darstellung,
   * ohne jede Darstellung ''.
   */
  readonly functionKind: string;
  /** Seiten der Darstellungen, Hauptdarstellung zuerst. */
  readonly pageIds: readonly string[];
  readonly articles: readonly {
    readonly manufacturer: string;
    readonly orderNumber: string;
    readonly description: string;
    /** In Stück bzw. Metern. */
    readonly quantity: number;
  }[];
}
/** Gezeichnete Linie; `electrical` ist auf Übersichts-, Fluid- und Verfahrensseiten `false`. */
interface PluginWire {
  readonly id: string;
  readonly pageId: string;
  readonly electrical: boolean;
  readonly number: string;
  /** In mm² oder `null`. */
  readonly crossSection: number | null;
  readonly color: string | null;
  /** Name des Netzes; '' ohne Netz. */
  readonly net: string;
}
interface PluginText {
  readonly id: string;
  readonly pageId: string;
  readonly content: string;
  readonly position: PluginPoint;
}
/** Verbindung von Anschluss zu Anschluss wie in der Verbindungsliste. */
interface PluginConnection {
  readonly from: string;
  readonly to: string;
  readonly number: string;
  readonly crossSection: number | null;
  readonly color: string | null;
  /** Kabel und Ader, z. B. `-W1:2`; sonst ''. */
  readonly cableCore: string;
  readonly wireIds: readonly string[];
}
interface PluginRecords {
  readonly page: PluginPage;
  readonly device: PluginDevice;
  readonly wire: PluginWire;
  readonly text: PluginText;
  readonly connection: PluginConnection;
}
type PluginRecordKind = keyof PluginRecords;
interface PluginQueryResult<T> {
  /** Stand des Dokuments, für `expectedRevision`. */
  readonly revision: number;
  readonly total: number;
  readonly records: readonly T[];
}
/**
 * Änderungen. `ref` benennt ein neues Objekt; spätere Schritte desselben Aufrufs verwenden es als `$<ref>` an Stelle
 * einer ID. Weggelassene Felder bleiben unverändert; `''` setzt ein Feld leer (`productCode: ''` entfernt das
 * Kennzeichen).
 */
type PluginOperation =
  | {
      readonly type: 'updateDevice';
      readonly id: string;
      readonly productCode?: string;
      readonly description?: string;
      /** '' entfernt die Eigenschaft. */
      readonly properties?: Readonly<Record<string, string>>;
    }
  | {
      readonly type: 'updateWire';
      readonly id: string;
      readonly number?: string;
      readonly crossSection?: number | null;
      readonly color?: string | null;
    }
  | {
      readonly type: 'updateText';
      readonly id: string;
      readonly content: string;
    }
  | {
      readonly type: 'updatePage';
      readonly id: string;
      readonly title: string;
    }
  | {
      /**
       * Neue Seite mit Struktur, Format und Rahmen von `afterPageId` und der nächsten freien Nummer dahinter. Ohne
       * `kind` gleiche Seitenart. Raster und Schriftfeldwerte werden nicht kopiert.
       */
      readonly type: 'createPage';
      readonly ref?: string;
      readonly afterPageId: string;
      readonly kind?: string;
      readonly title: string;
    }
  | {
      /** Auf dem Grafik-Layer, links an der Grundlinie; ohne `height` die Texthöhe des Projekts. */
      readonly type: 'createText';
      readonly pageId: string;
      readonly position: PluginPoint;
      readonly content: string;
      readonly height?: number;
    }
  | {
      /**
       * Makro wie beim Einfügen aus der Bibliothek, mit neuen Kennzeichen. Werte aus `values` gehen dem Wertesatz
       * `valueSet` (Name) vor, sonst gilt die Vorgabe des Makros. Die eingefügten Objekte bekommen kein `ref`.
       * Höchstens 100 je Aufruf.
       */
      readonly type: 'insertMacro';
      readonly macroId: string;
      readonly pageId: string;
      readonly position: PluginPoint;
      readonly valueSet?: string;
      readonly values?: Readonly<Record<string, string>>;
    }
  | {
      readonly type: 'deleteObjects';
      readonly ids: readonly string[];
    };
interface PluginEditResult {
  readonly revision: number;
  /** IDs zu den vergebenen `ref`. */
  readonly created: Readonly<Record<string, string>>;
}
interface PluginTable {
  readonly title: string;
  readonly columns: readonly string[];
  readonly rows: readonly {
    readonly cells: readonly string[];
    /** Klick auf die Zeile springt zu diesem Objekt, Betriebsmittel oder dieser Seite. */
    readonly targetId?: string;
  }[];
}
interface PluginFormField {
  readonly key: string;
  readonly label: string;
  readonly type: 'text' | 'number' | 'checkbox' | 'choice';
  readonly defaultValue?: string;
  readonly choices?: readonly string[];
}
/**
 * Globales Objekt `ecad` im Plugin. Fehler kommen als abgelehntes Promise mit `error.name` aus
 * `PluginErrorNames`. Texte sind immer reiner Text, nie HTML.
 */
interface EcadPluginApi {
  readonly apiVersion: string;
  readonly language: 'de' | 'en';
  readonly commands: {
    /** `id` steht im Manifest unter `commands`. Skripte brauchen das nicht: Sie laufen von oben nach unten. */
    register(id: string, run: () => void | Promise<void>): void;
  };
  readonly project: {
    get(): Promise<{
      readonly name: string;
      readonly description: string;
    }>;
  };
  readonly document: {
    /** Recht `document:read`. */
    query<K extends PluginRecordKind>(
      kind: K,
      options?: {
        readonly offset?: number;
        readonly limit?: number;
      },
    ): Promise<PluginQueryResult<PluginRecords[K]>>;
    /** Recht `document:read`. IDs der ausgewählten Objekte. */
    selection(): Promise<readonly string[]>;
    /**
     * Recht `document:write`. Alles oder nichts; ein Aufruf ist ein Schritt für „Rückgängig“ mit der Beschriftung
     * `label`. Mit `expectedRevision` scheitert der Aufruf, wenn der Anwender inzwischen etwas geändert hat.
     */
    edit(
      label: string,
      operations: readonly PluginOperation[],
      options?: {
        readonly expectedRevision?: number;
      },
    ): Promise<PluginEditResult>;
  };
  readonly macros: {
    /** Recht `document:read`. */
    list(): Promise<
      readonly {
        readonly id: string;
        readonly name: string;
        readonly category: string;
        readonly valueSets: readonly string[];
      }[]
    >;
  };
  readonly ui: {
    showMessage(text: string): Promise<void>;
    /** Tabellenfenster mit Sprung zur Fundstelle und „Als CSV speichern“ durch den Anwender. */
    showTable(table: PluginTable): Promise<void>;
    /** `null`, wenn der Anwender abbricht. Werte als Text, Häkchen `true`/`false`. */
    askForm(
      title: string,
      fields: readonly PluginFormField[],
    ): Promise<Readonly<Record<string, string>> | null>;
  };
  /** Erscheint im Ausgabefenster. */
  log(text: string): void;
}
/**
 * - `PermissionDenied`: Recht fehlt im Manifest bzw. ist für das Skript nicht gesetzt.
 * - `InvalidArgument`: Form oder Wert ungültig, unbekannte ID.
 * - `Rejected`: Das Programm lehnt die Änderung ab (Regel des Modells); `message` nennt den Grund.
 * - `Locked`: Revision geprüft oder freigegeben. `Busy`: Der Anwender zeichnet gerade.
 * - `Conflict`: Stand hat sich geändert. `NoProject`. `LimitExceeded`.
 */
type PluginErrorName =
  | 'PermissionDenied'
  | 'InvalidArgument'
  | 'Rejected'
  | 'Locked'
  | 'Busy'
  | 'Conflict'
  | 'NoProject'
  | 'LimitExceeded';
declare const ecad: EcadPluginApi;
