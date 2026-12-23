import type { DocumentState } from '../contracts/commands';
import type { ProjectInfo } from '../contracts/project';
import type {
  LanguageCode,
  LocalizeDocument,
  LocalizedDocument,
  Translation,
} from '../contracts/translation';
import { EntityTextFields, ProjectTextFields, isTranslatable } from './fields';
import type { TextVisitor } from './fields';
import { findText, indexTranslations } from './lookup';

export interface LocalizeDictionary {
  /** Quellsprache des Projekts. */
  readonly source: LanguageCode;
  readonly translations: Iterable<Translation>;
}

/**
 * Sprachsicht mit übergebenem Wörterbuch (ADR 0063). Nur Maps mit ersetzten Texten werden kopiert; die
 * Indizes des Zustands (nur IDs) gelten unverändert weiter.
 */
export function localizeWithDictionary(
  state: DocumentState,
  projectInfo: ProjectInfo,
  language: LanguageCode,
  dictionary: LocalizeDictionary,
): LocalizedDocument {
  if (language === dictionary.source) return { state, projectInfo, missingCount: 0 };
  const index = indexTranslations(dictionary.translations);
  const missing = new Set<string>();
  const translate: TextVisitor = (slot) => {
    const text = findText(index, slot.kind, slot.source, language);
    if (text !== undefined && text !== '') return text;
    if (slot.translatedIn?.some((l) => l === language) !== true) missing.add(slot.source);
    return null;
  };

  const maps = new Map<string, Map<string, unknown>>();
  for (const f of EntityTextFields) {
    const original = state[f.map] as ReadonlyMap<string, unknown>;
    const selected = f.select?.(state);
    for (const [id, entity] of maps.get(f.map) ?? original) {
      if (selected !== undefined && !selected.has(id)) continue;
      const next = f.visit(entity, translate);
      if (next === entity) continue;
      let copy = maps.get(f.map);
      if (copy === undefined) maps.set(f.map, (copy = new Map(original)));
      // Ein vorhandener Schlüssel wird ersetzt: Reihenfolge und Durchlauf bleiben gleich.
      copy.set(id, next);
    }
  }

  let info = projectInfo;
  for (const { key } of ProjectTextFields) {
    const source = projectInfo[key];
    if (!isTranslatable(source)) continue;
    const text = translate({ kind: 'project', source, maxLength: 0 });
    if (text !== null && text !== source) info = { ...info, [key]: text };
  }

  return {
    state: maps.size === 0 ? state : withMaps(state, Object.fromEntries(maps)),
    projectInfo: info,
    missingCount: missing.size,
  };
}

/** Zustand mit ersetzten Maps. Abfragen, die Entitäten liefern, müssen die ersetzten liefern. */
function withMaps(state: DocumentState, maps: object): DocumentState {
  const next: DocumentState = {
    ...state,
    ...(maps as Partial<DocumentState>),
    findPotentialByName(name) {
      const found = state.findPotentialByName(name);
      return found && next.potentials.get(found.id);
    },
    findTerminalTypeByName(name) {
      const found = state.findTerminalTypeByName(name);
      return found && next.terminalTypes.get(found.id);
    },
    getPlcModuleByDevice(deviceId) {
      const found = state.getPlcModuleByDevice(deviceId);
      return found && next.plcModules.get(found.id);
    },
    findCableTypeByName(name) {
      const found = state.findCableTypeByName(name);
      return found && next.cableTypes.get(found.id);
    },
    findArticleByKey(key) {
      const found = state.findArticleByKey(key);
      return found && next.articles.get(found.id);
    },
    getCabinetByLocation(locationNodeId) {
      const found = state.getCabinetByLocation(locationNodeId);
      return found && next.cabinets.get(found.id);
    },
  };
  return next;
}

const cache = new WeakMap<DocumentState, Map<LanguageCode, [ProjectInfo, LocalizedDocument]>>();

/** Contract `LocalizeDocument`, je Zustand und Sprache zwischengespeichert. */
export const localizeDocument: LocalizeDocument = (state, projectInfo, language) => {
  let byLanguage = cache.get(state);
  if (byLanguage === undefined)
    cache.set(state, (byLanguage = new Map<LanguageCode, [ProjectInfo, LocalizedDocument]>()));
  const known = byLanguage.get(language);
  if (known?.[0] === projectInfo) return known[1];
  const result = localizeWithDictionary(state, projectInfo, language, {
    source: state.settings.languages.source,
    translations: state.translations.values(),
  });
  byLanguage.set(language, [projectInfo, result]);
  return result;
};
