import type { EntityId } from '../contracts/document';
import type { LanguageCode, Translation, TranslationScope } from '../contracts/translation';

/** Wörterbuch nach Bereich und Quelltext. */
export interface TranslationIndex {
  get(scope: TranslationScope, source: string): Translation | undefined;
}

export function indexTranslations(
  translations: Iterable<Translation>,
): TranslationIndex & { readonly ids: ReadonlySet<EntityId> } {
  const byScope = new Map<TranslationScope, Map<string, Translation>>();
  const ids = new Set<EntityId>();
  for (const t of translations) {
    let bySource = byScope.get(t.scope);
    if (bySource === undefined) byScope.set(t.scope, (bySource = new Map<string, Translation>()));
    bySource.set(t.source, t);
    ids.add(t.id);
  }
  return { ids, get: (scope, source) => byScope.get(scope)?.get(source) };
}

/** Übersetzung eines Textes: Eintrag der Textart vor `all`, je Sprache. */
export function findText(
  index: TranslationIndex,
  kind: TranslationScope,
  source: string,
  language: LanguageCode,
): string | undefined {
  const own = index.get(kind, source)?.texts;
  if (own !== undefined && Object.hasOwn(own, language)) return own[language];
  const all = index.get('all', source)?.texts;
  return all !== undefined && Object.hasOwn(all, language) ? all[language] : undefined;
}
