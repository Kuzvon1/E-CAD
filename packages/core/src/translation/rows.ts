import type { EntityId } from '../contracts/document';
import { TranslatableTextKinds } from '../contracts/translation';
import type {
  TranslatableTextKind,
  Translation,
  TranslationRow,
  TranslationScope,
} from '../contracts/translation';
import type { TextUsage } from './fields';
import { indexTranslations } from './lookup';

const ScopeOrder: readonly TranslationScope[] = ['all', ...TranslatableTextKinds];

interface Group {
  readonly scope: TranslationScope;
  readonly source: string;
  readonly entry: Translation | undefined;
  readonly kinds: Set<TranslatableTextKind>;
  usageCount: number;
  firstUse: { kind: TranslatableTextKind; id: EntityId } | null;
}

/**
 * Zeilen des Übersetzungsmanagers und der Austauschdatei. Ein Text steht einmal unter `all` und gilt für
 * alle Textarten ohne eigenen Eintrag; jeder Eintrag für eine Textart hat seine eigene Zeile. Damit ist
 * (Bereich, Quelltext) eindeutig. Unbenutzte Einträge haben `usageCount` 0.
 */
export function buildTranslationRows(
  usages: readonly TextUsage[],
  translations: Iterable<Translation>,
): TranslationRow[] {
  const entries = [...translations];
  const index = indexTranslations(entries);
  const groups = new Map<string, Group>();
  const group = (scope: TranslationScope, source: string): Group => {
    const key = JSON.stringify([scope, source]);
    let found = groups.get(key);
    if (found === undefined) {
      found = {
        scope,
        source,
        entry: index.get(scope, source),
        kinds: new Set(),
        usageCount: 0,
        firstUse: null,
      };
      groups.set(key, found);
    }
    return found;
  };
  for (const u of usages) {
    const g = group(index.get(u.kind, u.source) === undefined ? 'all' : u.kind, u.source);
    g.usageCount++;
    g.kinds.add(u.kind);
    g.firstUse ??= { kind: u.kind, id: u.id };
  }
  for (const t of entries) group(t.scope, t.source);

  return [...groups.values()]
    .sort((a, b) =>
      a.source < b.source
        ? -1
        : a.source > b.source
          ? 1
          : ScopeOrder.indexOf(a.scope) - ScopeOrder.indexOf(b.scope),
    )
    .map((g) => ({
      translationId: g.entry?.id ?? null,
      scope: g.scope,
      source: g.source,
      texts: g.entry?.texts ?? {},
      usageCount: g.usageCount,
      kinds: TranslatableTextKinds.filter((k) => g.kinds.has(k)),
      firstUse: g.firstUse,
    }));
}
