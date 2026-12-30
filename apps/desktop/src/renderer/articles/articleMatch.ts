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
  ArticleKey,
  ArticleSuggestResponse,
  ArticleSwapPlan,
  ArticleSwapRow,
  DocumentState,
  DrawnPole,
  EcadResult,
  EntityId,
  FunctionKind,
  StockPole,
  SwapArticleInput,
} from '@ecad/core/contracts';
import { accessoryKeys, keyText } from './articleForm';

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

/** Gleiche Kontakte: `poles` > 1 bei mehrpoligen Hauptkontakten eines Schaltzeichens. */
export interface KindCount {
  readonly kind: FunctionKind;
  readonly poles: number;
  readonly count: number;
}

/**
 * Gezeichnete Kontakte je Funktionsart und Polzahl, in der Reihenfolge des Auftretens. Die Hauptkontakte eines
 * Schaltzeichens zählen als ein Kontakt mit mehreren Polen.
 */
export function countByKind(
  poles: readonly Pick<DrawnPole, 'kind' | 'objectId' | 'circuit'>[],
): readonly KindCount[] {
  const units = new Map<string, { readonly kind: FunctionKind; poles: number }>();
  for (const [i, p] of poles.entries()) {
    const id = p.circuit === 'main' ? `${p.objectId}/${p.kind}` : `#${String(i)}`;
    const unit = units.get(id);
    if (unit === undefined) units.set(id, { kind: p.kind, poles: 1 });
    else unit.poles += 1;
  }
  const counts = new Map<string, KindCount>();
  for (const { kind, poles: n } of units.values()) {
    const id = `${kind}/${String(n)}`;
    counts.set(id, { kind, poles: n, count: (counts.get(id)?.count ?? 0) + 1 });
  }
  return [...counts.values()];
}

/** Freie Pole nach Funktionen zusammengefasst, in der Reihenfolge des Vorrats. */
export function freeFunctions(
  poles: readonly StockPole[],
): readonly { readonly kind: FunctionKind; readonly names: readonly string[] }[] {
  const groups = new Map<string, { readonly kind: FunctionKind; readonly names: string[] }>();
  for (const p of poles) {
    const group = groups.get(p.functionKey);
    const name = p.names.join('/');
    if (group === undefined) groups.set(p.functionKey, { kind: p.kind, names: [name] });
    else group.names.push(name);
  }
  return [...groups.values()];
}

/** Vorschläge ohne den Artikel, der getauscht werden soll. */
export function withoutCurrent(
  response: ArticleSuggestResponse,
  current: ArticleKey | undefined,
): Pick<ArticleSuggestResponse, 'suggestions' | 'total'> {
  if (current === undefined) return response;
  const key = keyText(current);
  const suggestions = response.suggestions.filter((s) => keyText(s.article) !== key);
  return {
    suggestions,
    total: response.total - (response.suggestions.length - suggestions.length),
  };
}

export const rowKey = (row: Pick<ArticleSwapRow, 'drawn'>): string =>
  `${row.drawn.objectId}/${String(row.drawn.poleIndex)}`;

/** Vorauswahl einer Umbenennung: nicht bei unvollständigen Angaben und nicht, wenn die Zuordnung nur geraten ist. */
export const isPreselected = (row: ArticleSwapRow, incomplete: boolean): boolean =>
  !incomplete && row.uncertain !== true;

/**
 * Anschlussnamen, die nach dem Tausch doppelt wären: Ein Kontakt bekommt sie, ein anderer behält sie, weil der Artikel ihn
 * nicht abdeckt oder seine Umbenennung abgewählt ist.
 */
export function nameClashes(
  rows: readonly ArticleSwapRow[],
  isOn: (row: ArticleSwapRow) => boolean,
): readonly string[] {
  const staying = new Map<string, EntityId>();
  for (const row of rows) {
    if (row.action === 'kept' || (row.action === 'renamed' && isOn(row))) continue;
    for (const name of row.drawn.names) if (name !== '') staying.set(name, row.drawn.objectId);
  }
  const out = new Set<string>();
  for (const row of rows) {
    if (row.action !== 'renamed' || !isOn(row)) continue;
    for (const name of row.toNames ?? []) {
      const other = staying.get(name);
      if (other !== undefined && other !== row.drawn.objectId) out.add(name);
    }
  }
  return [...out];
}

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
