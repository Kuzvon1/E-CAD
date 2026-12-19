import type { Command, DocumentState } from './commands';
import type { DeviceDesignationFormatter, DeviceRole, FunctionKind } from './device';
import type { EntityId } from './document';
import type { EcadResult } from './errors';

/**
 * Eigenschaftenfenster und Navigator (M2). Beides sind ABGELEITETE Sichten auf den DocumentState,
 * berechnet in core (rein, testbar); die UI (apps/desktop) zeigt sie generisch an und ändert nur über
 * Commands. Damit bleibt Fachlogik (welche Felder, welche Wertebereiche, Mehrfachauswahl) aus der UI.
 */

// ---------------------------------------------------------------------------
// Eigenschaftenfenster
// ---------------------------------------------------------------------------

/** Was angezeigt wird: Seitenobjekte (Mehrfachauswahl), ein Betriebsmittel oder eine Seite. */
export type PropertyTarget =
  | { readonly type: 'objects'; readonly ids: readonly EntityId[] }
  | { readonly type: 'device'; readonly id: EntityId }
  | { readonly type: 'page'; readonly id: EntityId };

/**
 * Feldarten. `length` = 1/100 mm (UI zeigt mm), `angle` = 1/1000 Grad (UI zeigt Grad),
 * `designation` = Betriebsmittelkennzeichen als Text (Eingabe wird per rules/ geparst),
 * `layer`/`structureNode` = Auswahl aus `options`.
 */
export const PropertyFieldTypes = [
  'text',
  'multilineText',
  'integer',
  'length',
  'angle',
  'enum',
  'boolean',
  'color',
  'layer',
  'structureNode',
  'designation',
] as const;
export type PropertyFieldType = (typeof PropertyFieldTypes)[number];

export type PropertyValue = string | number | boolean | null;

/** Unterschiedliche Werte in einer Mehrfachauswahl. */
export interface MixedPropertyValue {
  readonly mixed: true;
}

export interface PropertyOption {
  readonly value: string;
  /** i18n-Schlüssel oder fertiger Text (z. B. Layername, Kennzeichen). Genau eines gesetzt. */
  readonly labelKey?: string | undefined;
  readonly label?: string | undefined;
}

export interface PropertyField {
  /** Stabiler Schlüssel, z. B. `device.designation`, `device.description`, `symbol.rotation`, `object.layerId`. */
  readonly key: string;
  readonly labelKey: string;
  readonly type: PropertyFieldType;
  readonly value: PropertyValue | MixedPropertyValue;
  readonly readOnly: boolean;
  readonly options?: readonly PropertyOption[] | undefined;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  readonly maxLength?: number | undefined;
}

export interface PropertyGroup {
  /** z. B. `general`, `device`, `symbol`, `geometry`, `style`, `deviceProperties`. */
  readonly id: string;
  readonly labelKey: string;
  readonly fields: readonly PropertyField[];
}

export interface PropertySheet {
  readonly target: PropertyTarget;
  /** i18n-Schlüssel der Überschrift (z. B. `inspector.title.symbol`) und Anzahl der Objekte. */
  readonly titleKey: string;
  readonly count: number;
  readonly groups: readonly PropertyGroup[];
}

export interface PropertyEdit {
  readonly key: string;
  readonly value: PropertyValue;
}

export interface PropertySheetContext {
  readonly formatDesignation: DeviceDesignationFormatter;
}

/**
 * core `buildPropertySheet`: Felder je Ziel. Bei Mehrfachauswahl nur gemeinsame Felder; abweichende
 * Werte als `MixedPropertyValue`. Leere/ungültige Ziele → Sheet ohne Gruppen.
 */
export type BuildPropertySheet = (
  state: DocumentState,
  target: PropertyTarget,
  context: PropertySheetContext,
) => PropertySheet;

/**
 * core `createPropertyEditCommand`: Änderungen eines Sheets als EIN Command (ein Undo-Schritt).
 * Unbekannter Schlüssel, falscher Typ, schreibgeschütztes Feld → Fehler beim Erzeugen
 * (`VALIDATION_FAILED`); fachliche Fehler (z. B. doppeltes Kennzeichen) → beim `prepare`.
 */
export type CreatePropertyEditCommand = (
  target: PropertyTarget,
  edits: readonly PropertyEdit[],
) => EcadResult<Command>;

// ---------------------------------------------------------------------------
// Betriebsmittel-Navigator
// ---------------------------------------------------------------------------

/** Darstellung eines Betriebsmittels (Symbolinstanz) mit Seitenbezug für die Navigation. */
export interface DeviceRepresentation {
  readonly objectId: EntityId;
  readonly pageId: EntityId;
  /** Seitenkennung, z. B. `=A1+S1/3`. */
  readonly pageLabel: string;
  readonly role: DeviceRole;
  readonly functionKind: FunctionKind;
  /** Name des Symbols in der UI-Sprache. */
  readonly symbolName: string;
}

export type DeviceTreeNode =
  | {
      readonly type: 'structure';
      readonly id: EntityId | null;
      /** z. B. `=A1+S1`; `null`-Knoten = „ohne Zuordnung“. */
      readonly label: string;
      readonly children: readonly DeviceTreeNode[];
    }
  | {
      readonly type: 'device';
      readonly deviceId: EntityId;
      /** Vollständiges Kennzeichen. */
      readonly label: string;
      readonly description: string;
      /** `false` = keine Darstellung auf einer Seite (nicht platziert). */
      readonly placed: boolean;
      readonly representations: readonly DeviceRepresentation[];
    };

export interface DeviceTreeOptions {
  /** `structure`: Gruppen nach =/+; `flat`: alphabetische Liste. */
  readonly grouping: 'structure' | 'flat';
  /** Filter auf Kennzeichen/Funktionstext (Groß-/Kleinschreibung egal), '' = alles. */
  readonly filter: string;
  readonly language: 'de' | 'en';
  readonly formatDesignation: DeviceDesignationFormatter;
  readonly formatPageLabel: (pageId: EntityId) => string;
}

/** core `buildDeviceTree`: sortiert nach Kennzeichen (natürliche Sortierung, K2 vor K10). */
export type BuildDeviceTree = (
  state: DocumentState,
  options: DeviceTreeOptions,
) => readonly DeviceTreeNode[];

/** core `getDeviceRepresentations`: Darstellungen eines Betriebsmittels in Seitenreihenfolge. */
export type GetDeviceRepresentations = (
  state: DocumentState,
  deviceId: EntityId,
  options: Pick<DeviceTreeOptions, 'language' | 'formatPageLabel'>,
) => readonly DeviceRepresentation[];
