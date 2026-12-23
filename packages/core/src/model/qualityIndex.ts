/**
 * Abgeleitete Zugriffe auf Revisionen und Wörterbuch. Zwischengespeichert je Map: Zustände teilen unveränderte
 * Maps, deshalb braucht es keine inkrementelle Pflege.
 */
import type { EntityId } from '../contracts/document';
import type { Revision } from '../contracts/revision';
import type { Translation, TranslationScope } from '../contracts/translation';

const revisionOrder = new WeakMap<ReadonlyMap<EntityId, Revision>, readonly EntityId[]>();
const translationKeys = new WeakMap<
  ReadonlyMap<EntityId, Translation>,
  ReadonlyMap<string, Translation>
>();

export function revisionIdsBySortIndex(
  revisions: ReadonlyMap<EntityId, Revision>,
): readonly EntityId[] {
  let ids = revisionOrder.get(revisions);
  if (ids === undefined) {
    ids = [...revisions.values()].sort((a, b) => a.sortIndex - b.sortIndex).map((r) => r.id);
    revisionOrder.set(revisions, ids);
  }
  return ids;
}

/** Eintrag für die Textart, sonst für `all`. */
export function lookupTranslation(
  translations: ReadonlyMap<EntityId, Translation>,
  scope: TranslationScope,
  source: string,
): Translation | undefined {
  let index = translationKeys.get(translations);
  if (index === undefined) {
    index = new Map([...translations.values()].map((t) => [`${t.scope}\u0000${t.source}`, t]));
    translationKeys.set(translations, index);
  }
  return index.get(`${scope}\u0000${source}`) ?? index.get(`all\u0000${source}`);
}
