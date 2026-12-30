import {
  applyChangeSet,
  canonicalEquals,
  createDeviceFunctionLookup,
  getDeviceStock,
  getRequiredPoles,
  ok,
  planArticleSwap,
  swapArticle,
} from '@ecad/core';
import type {
  ArticleData,
  ArticleKey,
  ArticleSwapPlan,
  ArticleSwapRow,
  DocumentState,
  DrawnPole,
  EcadResult,
  EntityId,
  FunctionKind,
  SwapArticleInput,
} from '@ecad/core/contracts';

/** Rechnungen des Dialogs „Vorschlag und Tausch“ (ADR 0089), ohne React. */

export interface AssignmentOption {
  readonly id: EntityId;
  readonly name: string;
  readonly variant: string;
  /** Zählt in der aktiven Variante. In den übrigen benennt ein Tausch nichts um. */
  readonly effective: boolean;
}

export function assignmentOptions(
  state: DocumentState,
  deviceId: EntityId,
): readonly AssignmentOption[] {
  const lookup = createDeviceFunctionLookup(state);
  const parts = state
    .getAssignmentIds({ kind: 'device', id: deviceId })
    .flatMap((id) => state.articleAssignments.get(id) ?? [])
    .filter((a) => a.purpose === 'part');
  const own = lookup.activeVariant !== '' && parts.some((a) => a.variant === lookup.activeVariant);
  return parts.map((a) => {
    const article = state.articles.get(a.articleId);
    return {
      id: a.id,
      name: article === undefined ? '' : `${article.manufacturer} ${article.orderNumber}`,
      variant: a.variant,
      effective: a.variant === (own ? lookup.activeVariant : ''),
    };
  });
}

/** Was der gesuchte Artikel abdecken muss: Gezeichnetes, das die bleibenden Artikel nicht haben. */
export function requiredFor(
  state: DocumentState,
  deviceId: EntityId,
  assignmentId: EntityId | null,
): readonly DrawnPole[] {
  const effective = assignmentOptions(state, deviceId).filter((a) => a.effective);
  // Eine nicht aktive Variante steht für sich; die Artikel der aktiven decken dort nichts.
  const keep =
    assignmentId === null || effective.some((a) => a.id === assignmentId)
      ? effective.map((a) => a.id).filter((id) => id !== assignmentId)
      : [];
  return getRequiredPoles(state, deviceId, keep);
}

/** Anzahl der Pole je Funktionsart, in der Reihenfolge des Auftretens. */
export function countByKind(
  poles: readonly { readonly kind: FunctionKind }[],
): readonly { readonly kind: FunctionKind; readonly count: number }[] {
  const counts = new Map<FunctionKind, number>();
  for (const p of poles) counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1);
  return [...counts].map(([kind, count]) => ({ kind, count }));
}

export const accessoryKeys = (article: ArticleData): readonly ArticleKey[] =>
  article.accessories.map((a) => ({
    manufacturer: a.manufacturer === '' ? article.manufacturer : a.manufacturer,
    orderNumber: a.orderNumber,
  }));

export const rowKey = (row: Pick<ArticleSwapRow, 'drawn'>): string =>
  `${row.drawn.objectId}/${String(row.drawn.poleIndex)}`;

export interface SwapPreview {
  readonly plan: ArticleSwapPlan;
  /**
   * Danach hat mindestens ein Artikel des Geräts keine Angabe zu Funktionen. Umbenennungen sind dann zunächst
   * abgewählt: Dieser Artikel könnte die Kontakte haben.
   */
  readonly incomplete: boolean;
  /** Das Projekt hat diesen Artikel mit anderen Funktionen; es gelten die des Projekts. */
  readonly projectDiffers: boolean;
  /** Andere Betriebsmittel, deren Artikel durch den Tausch erstmals Funktionen bekommt. */
  readonly otherDevices: number;
}

export function previewSwap(
  state: DocumentState,
  input: SwapArticleInput,
  generateId: () => EntityId,
): EcadResult<SwapPreview> {
  const planned = planArticleSwap(state, input);
  if (!planned.ok) return planned;
  const plan = planned.value;
  // Ohne Umbenennungen, sonst scheiterte schon die Vorschau an einem gesperrten Layer.
  const changes = swapArticle({
    ...input,
    keepNames: plan.rows.map(({ drawn }) => ({
      objectId: drawn.objectId,
      poleIndex: drawn.poleIndex,
    })),
  }).prepare({ state, generateId });
  if (!changes.ok) return changes;
  const after = applyChangeSet(state, changes.value);
  if (!after.ok) return after;

  const completed = new Set(
    changes.value.changes.flatMap((c) =>
      c.kind === 'article' &&
      c.before !== null &&
      c.after !== null &&
      c.before.functions === undefined &&
      c.after.functions !== undefined
        ? [c.id]
        : [],
    ),
  );
  const others = new Set<EntityId>();
  if (completed.size > 0) {
    for (const a of state.articleAssignments.values()) {
      const article = state.articles.get(a.articleId);
      if (a.owner.kind !== 'device' || a.owner.id === input.deviceId || article === undefined) {
        continue;
      }
      const uses =
        completed.has(article.id) ||
        accessoryKeys(article).some((k) => completed.has(state.findArticleByKey(k)?.id ?? ''));
      if (uses) others.add(a.owner.id);
    }
  }
  const existing = state.findArticleByKey(input.article);
  const stock = getDeviceStock(after.value, input.deviceId);
  return ok({
    plan,
    incomplete: stock !== null && !stock.complete,
    projectDiffers:
      existing?.functions !== undefined &&
      !canonicalEquals(existing.functions, input.article.functions ?? null),
    otherDevices: others.size,
  });
}
