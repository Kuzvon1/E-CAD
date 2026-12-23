/**
 * Zustandsregeln der Entitäten aus M10 (Eindeutigkeit, Grenzen, Revisionsablauf), beim Schreiben (Ende eines
 * ChangeSets) UND beim Laden. Verweise auf Seiten und Stände sind absichtlich keine Invarianten: Revisionen nennen
 * auch gelöschte Seiten, und nach einem JSON-Import darf der Stand fehlen.
 */
import type { EntityChange, EntityKind, EntityTypeMap } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { QualityStateExtension } from '../contracts/qualityModel';
import { RevisionLimits, type Revision } from '../contracts/revision';
import { RuleConfigLimits } from '../contracts/ruleConfig';
import { TranslationLimits } from '../contracts/translation';
import { canonicalEquals } from './canonical';
import { fail } from './primitives';

export type QualityMaps = Pick<
  QualityStateExtension,
  'customRules' | 'ruleExceptions' | 'revisions' | 'translations'
>;

const QualityStateKeys = {
  customRule: 'customRules',
  ruleException: 'ruleExceptions',
  revision: 'revisions',
  translation: 'translations',
} as const;
type QualityKind = keyof typeof QualityStateKeys;

function unique<T>(
  items: Iterable<T>,
  key: (item: T) => string | number,
  reason: string,
  field: string,
): void {
  const seen = new Set<string | number>();
  for (const item of items) {
    const k = key(item);
    if (seen.has(k)) fail(reason, field);
    seen.add(k);
  }
}

/** Höchstens eine nicht freigegebene Revision, und zwar die letzte. */
function checkRevisionOrder(revisions: ReadonlyMap<EntityId, Revision>): void {
  let last = -1;
  for (const r of revisions.values()) last = Math.max(last, r.sortIndex);
  for (const r of revisions.values()) {
    if (r.status !== 'released' && r.sortIndex !== last) {
      fail('openRevisionNotLast', 'revision.status');
    }
  }
}

/** Eine der beiden Zahlen liegt am Ende des sicheren Bereichs. */
const mayRenumber = (a: Revision, b: Revision): boolean =>
  Math.max(a.sortIndex, b.sortIndex) > Number.MAX_SAFE_INTEGER - RevisionLimits.maxRevisions;

const Checks: Readonly<Record<QualityKind, (maps: QualityMaps) => void>> = {
  customRule: ({ customRules }) => {
    if (customRules.size > RuleConfigLimits.maxRules) fail('tooMany', 'customRule');
    unique(customRules.values(), (r) => r.name, 'duplicateRuleName', 'customRule.name');
  },
  ruleException: ({ ruleExceptions }) => {
    if (ruleExceptions.size > RuleConfigLimits.maxExceptions) fail('tooMany', 'ruleException');
    unique(ruleExceptions.values(), (e) => e.key, 'duplicateException', 'ruleException.key');
  },
  revision: ({ revisions }) => {
    if (revisions.size > RevisionLimits.maxRevisions) fail('tooMany', 'revision');
    unique(revisions.values(), (r) => r.label, 'duplicateRevisionLabel', 'revision.label');
    unique(revisions.values(), (r) => r.sortIndex, 'duplicateSortIndex', 'revision.sortIndex');
    checkRevisionOrder(revisions);
  },
  translation: ({ translations }) => {
    if (translations.size > TranslationLimits.maxEntries) fail('tooMany', 'translation');
    unique(
      translations.values(),
      (t) => `${t.scope}\u0000${t.source}`,
      'duplicateTranslation',
      'translation.source',
    );
  },
};

/** Laden: alle Regeln über den ganzen Bestand. */
export function checkAllQuality(maps: QualityMaps): void {
  for (const check of Object.values(Checks)) check(maps);
}

/** Schreiben: nur die betroffenen Arten, gegen den Stand am Ende des ChangeSets. */
export function checkQualityChanges(
  state: DocumentState,
  byKind: Readonly<Record<EntityKind, ReadonlyMap<string, EntityChange>>>,
  position: (kind: EntityKind, id: string) => number,
  mark: (index: number, kind: string) => void,
): void {
  for (const kind of Object.keys(QualityStateKeys) as QualityKind[]) {
    const changes = byKind[kind];
    if (changes.size === 0) continue;
    const key = QualityStateKeys[kind];
    const final = new Map<EntityId, unknown>(state[key]);
    for (const [id, change] of changes) {
      mark(position(kind, id), kind);
      if (change.after === null) final.delete(id);
      else final.set(id, change.after);
      if (kind === 'revision') {
        // Freigegeben bleibt unverändert; Undo (zurück auf „offen“) und Löschen bleiben möglich. Am Zahlenende
        // darf sich allein die Reihenfolgezahl ändern, damit neu durchgezählt werden kann (samt Undo).
        const before = change.before as EntityTypeMap['revision'] | null;
        const after = change.after as EntityTypeMap['revision'] | null;
        if (
          before?.status === 'released' &&
          after?.status === 'released' &&
          !canonicalEquals(before, {
            ...after,
            sortIndex: mayRenumber(before, after) ? before.sortIndex : after.sortIndex,
          })
        ) {
          fail('revisionImmutable', 'revision');
        }
      }
    }
    Checks[kind]({ ...state, [key]: final });
  }
}
