import type { DocumentState } from '../contracts/commands';
import type { ProjectInfo } from '../contracts/project';
import type { LanguageCode, LocalizedDocument, Translation } from '../contracts/translation';
import { EntityTextFields, ProjectTextFields, isTranslatable } from './fields';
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
  const translate = (kind: (typeof EntityTextFields)[number]['kind'], source: string) => {
    const text = findText(index, kind, source, language);
    if (text === undefined || text === '') {
      missing.add(source);
      return source;
    }
    return text;
  };

  const maps = new Map<string, Map<string, unknown>>();
  for (const f of EntityTextFields) {
    const original = state[f.map] as ReadonlyMap<string, unknown>;
    for (const [id, entity] of maps.get(f.map) ?? original) {
      const source = f.read(entity);
      if (source === null || !isTranslatable(source)) continue;
      const text = translate(f.kind, source);
      if (text === source) continue;
      let copy = maps.get(f.map);
      if (copy === undefined) maps.set(f.map, (copy = new Map(original)));
      // Ein vorhandener Schlüssel wird ersetzt: Reihenfolge und Durchlauf bleiben gleich.
      copy.set(id, f.write(entity, text));
    }
  }

  let info = projectInfo;
  for (const { key } of ProjectTextFields) {
    const source = projectInfo[key];
    if (!isTranslatable(source)) continue;
    const text = translate('project', source);
    if (text !== source) info = { ...info, [key]: text };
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
