import type { DocumentState } from '../contracts/commands';
import { CabinetLimits } from '../contracts/cabinet';
import { CableLimits } from '../contracts/cables';
import { DeviceLimits } from '../contracts/device';
import {
  PageLimits,
  PageObjectLimits,
  PropertyLimits,
  StructureLimits,
} from '../contracts/document';
import type { EntityId } from '../contracts/document';
import { ArticleLimits } from '../contracts/articles';
import { PlcLimits } from '../contracts/plc';
import { ProjectInfoLimits } from '../contracts/project';
import type { ProjectInfo } from '../contracts/project';
import { ReportDefinitionLimits } from '../contracts/reportTemplates';
import { TerminalLimits } from '../contracts/terminals';
import type { TranslatableTextKind } from '../contracts/translation';
import { PotentialLimits } from '../contracts/wiring';

/**
 * Die eine Liste aller übersetzbaren Felder (ADR 0063). Sammeln und Sprachsicht benutzen sie beide, damit
 * nie ein Text übersetzt wird, der im Übersetzungsmanager fehlt, und umgekehrt. Kennzeichen, Klemmen- und
 * Kanalnamen, Nummern, Adressen, SPS-Symbolnamen und Potenzialnamen stehen bewusst nicht darin.
 */

/** Ein Vorkommen eines übersetzbaren Textes. */
export interface TextUsage {
  readonly kind: TranslatableTextKind;
  /** Entität; bei `project` die Projekt-ID, bei `projectProperty` der Schlüssel. */
  readonly id: EntityId;
  /** Zeichengenau wie am Objekt. */
  readonly source: string;
  /** Grenze des Zielfelds. */
  readonly maxLength: number;
}

type MapKey = {
  [K in keyof DocumentState]: DocumentState[K] extends ReadonlyMap<string, unknown> ? K : never;
}[keyof DocumentState];

type EntityOf<K extends MapKey> = DocumentState[K] extends ReadonlyMap<string, infer V> ? V : never;

export interface EntityTextField {
  readonly kind: TranslatableTextKind;
  readonly map: MapKey;
  readonly maxLength: number;
  /** Der Text der Entität oder `null`, wenn sie dieses Feld nicht hat. */
  read(entity: unknown): string | null;
  /** Kopie mit ersetztem Text; nur für Entitäten, bei denen `read` einen Text liefert. */
  write(entity: unknown, text: string): unknown;
}

function field<K extends MapKey>(
  kind: TranslatableTextKind,
  map: K,
  maxLength: number,
  read: (entity: EntityOf<K>) => string | null,
  write: (entity: EntityOf<K>, text: string) => EntityOf<K>,
): EntityTextField {
  return {
    kind,
    map,
    maxLength,
    read: (entity) => read(entity as EntityOf<K>),
    write: (entity, text) => write(entity as EntityOf<K>, text),
  };
}

/** Felder, deren Entität den Text in `description` führt. */
const description = (
  kind: TranslatableTextKind,
  map: MapKey,
  maxLength: number,
): EntityTextField => ({
  kind,
  map,
  maxLength,
  read: (entity) => (entity as { readonly description: string }).description,
  write: (entity, text) => ({ ...(entity as object), description: text }),
});

// M10 Schritt b: `revision` (Beschreibung, Seitennotizen), sobald T1 die Entität angelegt hat.
export const EntityTextFields: readonly EntityTextField[] = [
  description('device', 'devices', DeviceLimits.descriptionMaxLength),
  field(
    'terminal',
    'stripEntries',
    TerminalLimits.descriptionMaxLength,
    (e) => (e.kind === 'accessory' ? null : e.description),
    (e, text) => (e.kind === 'accessory' ? e : { ...e, description: text }),
  ),
  field(
    'groupMarker',
    'stripEntries',
    TerminalLimits.labelMaxLength,
    (e) => (e.kind === 'accessory' && e.accessory === 'groupMarker' ? e.label : null),
    (e, text) => (e.kind === 'accessory' ? { ...e, label: text } : e),
  ),
  field(
    'page',
    'pages',
    PageLimits.titleMaxLength,
    (p) => p.title,
    (p, title) => ({ ...p, title }),
  ),
  description('structure', 'structureNodes', StructureLimits.descriptionMaxLength),
  field(
    'graphicText',
    'pageObjects',
    PageObjectLimits.maxTextLength,
    (o) => (o.kind === 'text' ? o.content : null),
    (o, content) => (o.kind === 'text' ? { ...o, content } : o),
  ),
  field(
    'plcChannel',
    'plcChannels',
    PlcLimits.textMaxLength,
    (c) => c.comment,
    (c, comment) => ({ ...c, comment }),
  ),
  description('potential', 'potentials', PotentialLimits.descriptionMaxLength),
  description('article', 'articles', ArticleLimits.descriptionMaxLength),
  description('cableType', 'cableTypes', CableLimits.descriptionMaxLength),
  description('terminalType', 'terminalTypes', TerminalLimits.descriptionMaxLength),
  description('cabinet', 'cabinets', CabinetLimits.descriptionMaxLength),
  field(
    'reportTitle',
    'reportDefinitions',
    ReportDefinitionLimits.titleMaxLength,
    (d) => d.title,
    (d, title) => ({ ...d, title }),
  ),
  field(
    'projectProperty',
    'properties',
    PropertyLimits.valueMaxLength,
    (p) => p.value,
    (p, value) => ({ ...p, value }),
  ),
];

/** Übersetzbare Felder des Projekts selbst (Textart `project`). */
export const ProjectTextFields: readonly {
  readonly key: 'name' | 'description';
  readonly maxLength: number;
}[] = [
  { key: 'name', maxLength: ProjectInfoLimits.nameMaxLength },
  { key: 'description', maxLength: ProjectInfoLimits.descriptionMaxLength },
];

/** Nur Texte mit sichtbarem Inhalt werden übersetzt. */
export const isTranslatable = (text: string): boolean => text.trim() !== '';

/**
 * Alle Vorkommen, in fester Reihenfolge (Felder wie in `EntityTextFields`, darin nach Schlüssel). Ohne
 * `projectInfo` fehlt die Textart `project`.
 */
export function listTextUsages(state: DocumentState, projectInfo?: ProjectInfo): TextUsage[] {
  const out: TextUsage[] = [];
  for (const f of EntityTextFields) {
    const found: TextUsage[] = [];
    for (const [id, entity] of state[f.map] as ReadonlyMap<string, unknown>) {
      const source = f.read(entity);
      if (source !== null && isTranslatable(source)) {
        found.push({ kind: f.kind, id, source, maxLength: f.maxLength });
      }
    }
    found.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const usage of found) out.push(usage);
  }
  if (projectInfo !== undefined) {
    for (const { key, maxLength } of ProjectTextFields) {
      const source = projectInfo[key];
      if (isTranslatable(source)) {
        out.push({ kind: 'project', id: projectInfo.projectId, source, maxLength });
      }
    }
  }
  return out;
}
