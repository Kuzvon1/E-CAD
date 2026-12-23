import type { DocumentState } from '../contracts/commands';
import { SupportedLanguages } from '../contracts/project';
import type { Language, ProjectInfo } from '../contracts/project';
import type { TitleBlockTemplate } from '../contracts/titleBlock';
import { RevisionLimits } from '../contracts/revision';
import type { Revision } from '../contracts/revision';
import { CabinetLimits } from '../contracts/cabinet';
import { CableLimits } from '../contracts/cables';
import { DeviceLimits } from '../contracts/device';
import {
  BuiltinIds,
  PageLimits,
  PageObjectLimits,
  PropertyLimits,
  StructureLimits,
} from '../contracts/document';
import type { EntityId } from '../contracts/document';
import { ArticleLimits } from '../contracts/articles';
import { PlcLimits } from '../contracts/plc';
import { ProjectInfoLimits } from '../contracts/project';
import { ReportDefinitionLimits } from '../contracts/reportTemplates';
import { TerminalLimits } from '../contracts/terminals';
import type { TranslatableTextKind } from '../contracts/translation';
import { PotentialLimits } from '../contracts/wiring';

/**
 * Die eine Liste aller übersetzbaren Felder (ADR 0063). Sammeln und Sprachsicht benutzen sie beide, damit
 * nie ein Text übersetzt wird, der im Übersetzungsmanager fehlt, und umgekehrt. Kennzeichen, Klemmen- und
 * Kanalnamen, Nummern, Adressen, SPS-Symbolnamen, Potenzialnamen und die Platzhalterfelder der
 * Schriftfeldvorlagen stehen bewusst nicht darin.
 */

/** Ein Vorkommen eines übersetzbaren Textes. */
export interface TextUsage {
  readonly kind: TranslatableTextKind;
  /**
   * Entität; bei `project` die Projekt-ID, bei `projectProperty` der Schlüssel, beim eingefrorenen
   * Seitentitel einer Revision die Seite.
   */
  readonly id: EntityId;
  /** Zeichengenau wie am Objekt. */
  readonly source: string;
  /** Grenze des Zielfelds. */
  readonly maxLength: number;
  /** Ausgabesprachen, in denen der Text auch ohne Wörterbucheintrag übersetzt ist (mitgelieferte Texte). */
  readonly translatedIn?: readonly Language[] | undefined;
}

export type TextSlot = Omit<TextUsage, 'id'> & { readonly id?: EntityId | undefined };

/** Liefert den Ersatztext oder `null`, wenn der Text bleibt. */
export type TextVisitor = (slot: TextSlot) => string | null;

type MapKey = {
  [K in keyof DocumentState]: DocumentState[K] extends ReadonlyMap<string, unknown> ? K : never;
}[keyof DocumentState];

type EntityOf<K extends MapKey> = DocumentState[K] extends ReadonlyMap<string, infer V> ? V : never;

export interface EntityTextField {
  readonly map: MapKey;
  /** Nur Entitäten, die auf Ausgaben erscheinen können; fehlt = alle. */
  readonly select?: ((state: DocumentState) => ReadonlySet<EntityId>) | undefined;
  /** Besucht alle Texte; liefert dieselbe Entität, wenn nichts ersetzt wurde. */
  visit(entity: unknown, visitor: TextVisitor): unknown;
}

/** Nur Texte mit sichtbarem Inhalt werden übersetzt. */
export const isTranslatable = (text: string): boolean => text.trim() !== '';

function field<K extends MapKey>(
  kind: TranslatableTextKind,
  map: K,
  maxLength: number,
  read: (entity: EntityOf<K>) => string | null,
  write: (entity: EntityOf<K>, text: string) => EntityOf<K>,
): EntityTextField {
  return {
    map,
    visit(entity, visitor) {
      const source = read(entity as EntityOf<K>);
      if (source === null || !isTranslatable(source)) return entity;
      const text = visitor({ kind, source, maxLength });
      return text === null || text === source ? entity : write(entity as EntityOf<K>, text);
    },
  };
}

/** Felder, deren Entität den Text in `description` führt. */
const description = (
  kind: TranslatableTextKind,
  map: MapKey,
  maxLength: number,
): EntityTextField => ({
  map,
  visit(entity, visitor) {
    const source = (entity as { readonly description: string }).description;
    if (!isTranslatable(source)) return entity;
    const text = visitor({ kind, source, maxLength });
    return text === null || text === source ? entity : { ...(entity as object), description: text };
  },
});

/** Anlass, Seitennotizen und die eingefrorenen Seitentitel. */
const revisionTexts: EntityTextField = {
  map: 'revisions',
  visit(entity, visitor) {
    const revision = entity as Revision;
    const replaced = new Set<string>();
    const replace = (slot: TextSlot): string => {
      if (!isTranslatable(slot.source)) return slot.source;
      const text = visitor(slot);
      if (text === null || text === slot.source) return slot.source;
      replaced.add(slot.source);
      return text;
    };
    const next: Revision = {
      ...revision,
      description: replace({
        kind: 'revision',
        source: revision.description,
        maxLength: RevisionLimits.descriptionMaxLength,
      }),
      pages: revision.pages.map((p) => ({
        ...p,
        title: replace({
          kind: 'page',
          id: p.pageId,
          source: p.title,
          maxLength: PageLimits.titleMaxLength,
        }),
        note: replace({
          kind: 'revision',
          source: p.note,
          maxLength: RevisionLimits.noteMaxLength,
        }),
      })),
    };
    return replaced.size > 0 ? next : entity;
  },
};

/** Vorlagen, die eine Seite, ein Bericht oder die Vorgabe benutzt. */
function usedTemplates(state: DocumentState): ReadonlySet<EntityId> {
  const used = new Set<EntityId>();
  const add = (id: EntityId | null): void => {
    if (id !== null) used.add(id);
  };
  // Darauf fallen Berichtsseiten ohne eigene Vorlage zurück (reports).
  add(BuiltinIds.defaultTitleBlockTemplate);
  add(state.settings.defaultTemplateId);
  add(state.settings.reports.templateId);
  for (const page of state.pages.values()) add(page.templateId);
  for (const d of state.reportDefinitions.values()) add(d.frameTemplateId);
  return used;
}

/**
 * Feste Texte im Schriftfeld. Die Ersetzung gilt nur für die Sprachsicht, die gespeicherte Vorlage bleibt.
 * Mitgelieferte Beschriftungen (`labelKey`) kennt die Ausgabe schon in ihren Sprachen; mit Wörterbuch-
 * eintrag entfällt der Schlüssel, damit er nicht wieder überschrieben wird.
 */
const templateTexts: EntityTextField = {
  map: 'titleBlockTemplates',
  select: usedTemplates,
  visit(entity, visitor) {
    const template = entity as TitleBlockTemplate;
    const graphics = template.definition.titleBlock.graphics.map((g) => {
      // Trennzeichen wie `/` sind kein Text.
      if (g.kind !== 'text' || !/\p{L}/u.test(g.content)) return g;
      const text = visitor({
        kind: 'templateText',
        source: g.content,
        maxLength: PageObjectLimits.maxTextLength,
        ...(g.labelKey === null ? {} : { translatedIn: SupportedLanguages }),
      });
      if (text === null) return g;
      return { ...g, content: text, labelKey: null };
    });
    const { definition } = template;
    if (graphics.every((g, i) => g === definition.titleBlock.graphics[i])) return entity;
    return {
      ...template,
      definition: { ...definition, titleBlock: { ...definition.titleBlock, graphics } },
    };
  },
};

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
    'plcModule',
    'plcModules',
    PlcLimits.textMaxLength,
    (m) => m.typeLabel,
    (m, typeLabel) => ({ ...m, typeLabel }),
  ),
  field(
    'projectProperty',
    'properties',
    PropertyLimits.valueMaxLength,
    (p) => p.value,
    (p, value) => ({ ...p, value }),
  ),
  revisionTexts,
  templateTexts,
];

/** Übersetzbare Felder des Projekts selbst (Textart `project`). */
export const ProjectTextFields: readonly {
  readonly key: 'name' | 'description';
  readonly maxLength: number;
}[] = [
  { key: 'name', maxLength: ProjectInfoLimits.nameMaxLength },
  { key: 'description', maxLength: ProjectInfoLimits.descriptionMaxLength },
];

export interface ListTextUsagesOptions {
  /**
   * Mitgelieferte Vorlagentexte mit aufnehmen. Vorgabe: nur wenn eine Zielsprache des Projekts sie nicht
   * von sich aus kennt.
   */
  readonly builtinTexts?: boolean | undefined;
}

const isSupported = (language: string): boolean =>
  (SupportedLanguages as readonly string[]).includes(language);

/**
 * Alle Vorkommen, in fester Reihenfolge (Felder wie in `EntityTextFields`, darin nach Schlüssel). Ohne
 * `projectInfo` fehlt die Textart `project`.
 */
export function listTextUsages(
  state: DocumentState,
  projectInfo?: ProjectInfo,
  options: ListTextUsagesOptions = {},
): TextUsage[] {
  const builtinTexts =
    options.builtinTexts ?? state.settings.languages.targets.some((l) => !isSupported(l));
  const out: TextUsage[] = [];
  for (const f of EntityTextFields) {
    const map = state[f.map] as ReadonlyMap<string, unknown>;
    const selected = f.select?.(state);
    const ids = [...map.keys()].filter((id) => selected?.has(id) ?? true).sort();
    for (const id of ids) {
      f.visit(map.get(id), (slot) => {
        if (builtinTexts || slot.translatedIn === undefined) {
          out.push({ ...slot, id: slot.id ?? id });
        }
        return null;
      });
    }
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
