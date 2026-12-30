import {
  checkArticleInput,
  checkAssignmentFields,
  keepCabinetMaterial,
  nextAssignmentSortIndex,
} from '../commands/articleSupport';
import { ChangeBuilder } from '../commands/builder';
import { failResult } from '../commands/helpers';
import {
  ArticleLimits,
  QuantityScale,
  type Article,
  type ArticleAssignment,
  type ArticleData,
} from '../contracts/articles';
import type { DocumentState } from '../contracts/commands';
import type {
  ArticleSwapPlan,
  DrawnPole,
  PlanArticleSwap,
  SwapArticleInput,
} from '../contracts/deviceFunctions';
import type { EntityId } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import { ok } from '../result';
import { builderFunctionLookup } from './builderLookup';
import { drawnPolesOfDevice } from './drawn';
import { occupancyOf } from './occupancy';
import { planNames } from './planNames';
import { effectiveDeviceAssignments, resolveDeviceStock } from './stock';

/** Artikel tauschen oder zusätzlich zuordnen (ADR 0089). Vorschau und Befehl rufen beide `prepareSwap` auf. */

/**
 * Projektartikel zum Schlüssel. Eine vorhandene Projektkopie bleibt; nur eine fehlende Angabe zu Funktionen wird
 * ergänzt, sonst könnte der Tausch einen vor M14 angelegten Artikel nie abgleichen.
 */
function projectArticle(b: ChangeBuilder, data: ArticleData, generateId: () => EntityId): Article {
  const existing = b.findArticleByKey(data);
  if (existing === undefined) {
    const created: Article = { ...keepCabinetMaterial(data, undefined), id: generateId() };
    b.putArticle(created);
    return created;
  }
  if (existing.functions !== undefined || data.functions === undefined) return existing;
  const completed: Article = { ...existing, functions: data.functions };
  b.putArticle(completed);
  return completed;
}

export interface PreparedSwap {
  /** Entwurf mit Artikeln und Zuordnung, noch ohne Umbenennungen. */
  readonly builder: ChangeBuilder;
  readonly plan: ArticleSwapPlan;
}

export function prepareSwap(
  state: DocumentState,
  input: SwapArticleInput,
  generateId: () => EntityId,
): EcadResult<PreparedSwap> {
  const { deviceId } = input;
  const b = new ChangeBuilder(state);
  if (b.device(deviceId) === undefined) return failResult('unknownDevice', { id: deviceId });
  const owner = { kind: 'device', id: deviceId } as const;
  let current: ArticleAssignment | undefined;
  if (input.assignmentId !== null) {
    current = b.assignment(input.assignmentId);
    if (current?.owner.kind !== 'device' || current.owner.id !== deviceId) {
      return failResult('assignmentNotOnDevice', { id: input.assignmentId });
    }
  } else if (b.assignmentsOfOwner(owner).length >= ArticleLimits.maxAssignmentsPerOwner) {
    return failResult('tooManyAssignments', { id: deviceId });
  }
  const checked = checkArticleInput(input.article);
  if (!checked.ok) return checked;
  const accessories: ArticleData[] = [];
  for (const a of input.accessories) {
    const r = checkArticleInput(a);
    if (!r.ok) return r;
    accessories.push(r.value);
  }

  const lookup = builderFunctionLookup(b);
  // Zusätzlicher Artikel: Hat das Gerät eigene Zuordnungen der aktiven Variante, zählen nur diese.
  const { activeVariant } = lookup;
  const variant =
    activeVariant !== '' &&
    effectiveDeviceAssignments(lookup, deviceId).some((a) => a.variant === activeVariant)
      ? activeVariant
      : '';
  for (const a of accessories) projectArticle(b, a, generateId);
  const article = projectArticle(b, checked.value, generateId);
  const next: ArticleAssignment =
    current === undefined
      ? {
          id: generateId(),
          articleId: article.id,
          owner,
          sortIndex: nextAssignmentSortIndex(b, owner),
          quantity: QuantityScale,
          quantityMode: 'fixed',
          purpose: 'part',
          variant,
        }
      : { ...current, articleId: article.id };
  const fields = checkAssignmentFields(b, next, article.unit);
  if (!fields.ok) return fields;
  b.putAssignment(next);

  const drawn = drawnPolesOfDevice(state, deviceId);
  const stock = resolveDeviceStock(lookup, deviceId);
  const withoutFunctions = article.functions === undefined;
  const effective = effectiveDeviceAssignments(lookup, deviceId).some((a) => a.id === next.id);
  // Ohne Angabe, bei einer nicht aktiven Variante und bei Leisten, Kabeln, Baugruppen bleibt jeder Name.
  if (withoutFunctions || !effective || lookup.hasOwnModel(deviceId)) {
    const plan: ArticleSwapPlan = {
      rows: drawn.map((d) => ({ drawn: d, action: 'kept', toNames: null })),
      freeAfter: stock === null ? [] : occupancyOf(stock, drawn).free,
      withoutFunctions,
    };
    return ok({ builder: b, plan });
  }
  const isPerPath = (d: DrawnPole): boolean => {
    const o = state.pageObjects.get(d.objectId);
    if (o?.kind !== 'symbol') return false;
    return state.projectSymbols.get(o.symbolId)?.definition.pathContactKinds !== undefined;
  };
  const { rows, free } = planNames(drawn, stock?.poles ?? [], isPerPath);
  return ok({ builder: b, plan: { rows, freeAfter: free, withoutFunctions } });
}

export const planArticleSwap: PlanArticleSwap = (state, input) => {
  let n = 0;
  // Nur für die Vorschau; keine echte ID beginnt so.
  const r = prepareSwap(state, input, () => `preview-${String(++n)}`);
  return r.ok ? ok(r.value.plan) : r;
};
