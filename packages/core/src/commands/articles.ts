import type {
  ArticleAssignment,
  ArticleAssignmentPatch,
  ArticleCommandFactories,
  ArticleData,
  ArticleOwnerRef,
  AssignArticleInput,
} from '../contracts/articles';
import { ArticleLimits } from '../contracts/articles';
import type { EntityId } from '../contracts/document';
import { ProjectSettingsId } from '../contracts/document';
import {
  CabinetMaterialPropertyKey,
  type AssignCabinetMaterial,
} from '../contracts/cabinetMaterial';
import {
  cabinetMaterialProfileOf,
  formatCabinetMaterialProfile,
  usedCabinetMaterialArticles,
  parseCabinetMaterialProfile,
} from '../cabinet/material';
import { ok } from '../result';
import { ChangeBuilder } from './builder';
import {
  checkArticleInput,
  checkAssignmentFields,
  nextAssignmentSortIndex,
  ownerExists,
  keepCabinetMaterial,
  sameArticleData,
} from './articleSupport';
import { failResult } from './helpers';

/**
 * Artikelbefehle (Contract `ArticleCommandFactories`, ADR 0035). Fehler → `INVALID_DOCUMENT_CHANGE` mit
 * `params.reason`; die Oberfläche übersetzt `commandErrors.articles.<reason>`.
 */

const withoutId = <T extends { readonly id: EntityId }>({ id: _id, ...rest }: T): Omit<T, 'id'> =>
  rest;

/** Projektartikel für die Daten anlegen oder (bei `update`) überschreiben; liefert die ID. */
function upsertArticle(
  b: ChangeBuilder,
  data: ArticleData,
  update: boolean,
  generateId: () => EntityId,
): EntityId {
  const existing = b.findArticleByKey(data);
  if (existing === undefined) {
    const id = generateId();
    b.putArticle({ ...keepCabinetMaterial(data, undefined), id });
    return id;
  }
  const next = keepCabinetMaterial(data, existing);
  if (update && !sameArticleData(existing, next)) b.putArticle({ ...next, id: existing.id });
  return existing.id;
}

const assignArticle: ArticleCommandFactories['assignArticle'] = (input: AssignArticleInput) => ({
  labelKey: 'commands.assignArticle',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const article = checkArticleInput(input.article);
    if (!article.ok) return article;
    if (input.owners.length === 0) return failResult('ownerNotFound');
    const accessories: ArticleData[] = [];
    for (const acc of input.accessories ?? []) {
      const r = checkArticleInput(acc);
      if (!r.ok) return r;
      accessories.push(r.value);
    }
    const unique = new Map<string, ArticleOwnerRef>();
    for (const o of input.owners) unique.set(`${o.kind}\u0000${o.id}`, o);
    const base = {
      quantity: input.quantity,
      quantityMode: input.quantityMode ?? 'fixed',
      purpose: input.purpose ?? 'part',
      variant: input.variant ?? '',
    } as const;
    for (const owner of unique.values()) {
      if (!ownerExists(b, owner)) return failResult('ownerNotFound', { id: owner.id });
      const ok1 = checkAssignmentFields(b, { ...base, owner }, article.value.unit);
      if (!ok1.ok) return ok1;
      if (b.assignmentsOfOwner(owner).length >= ArticleLimits.maxAssignmentsPerOwner) {
        return failResult('tooManyAssignments', { id: owner.id });
      }
    }
    for (const acc of accessories) upsertArticle(b, acc, false, generateId);
    const articleId = upsertArticle(
      b,
      article.value,
      input.onDifferentProjectArticle === 'updateProject',
      generateId,
    );
    for (const owner of unique.values()) {
      b.putAssignment({
        id: generateId(),
        articleId,
        owner,
        sortIndex: nextAssignmentSortIndex(b, owner),
        ...base,
      });
    }
    return ok(b.build());
  },
});

const updateAssignment: ArticleCommandFactories['updateAssignment'] = (
  assignmentId: EntityId,
  patch: ArticleAssignmentPatch,
) => ({
  labelKey: 'commands.updateAssignment',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const current = b.assignment(assignmentId);
    if (current === undefined) return failResult('unknownAssignment', { id: assignmentId });
    const next: ArticleAssignment = {
      ...current,
      ...(patch.quantity === undefined ? {} : { quantity: patch.quantity }),
      ...(patch.quantityMode === undefined ? {} : { quantityMode: patch.quantityMode }),
      ...(patch.purpose === undefined ? {} : { purpose: patch.purpose }),
      ...(patch.variant === undefined ? {} : { variant: patch.variant }),
      ...(patch.articleId === undefined ? {} : { articleId: patch.articleId }),
    };
    const article = b.article(next.articleId);
    if (article === undefined) return failResult('unknownArticle', { id: next.articleId });
    const r = checkAssignmentFields(b, next, article.unit);
    if (!r.ok) return r;
    b.putAssignment(next);
    return ok(b.build());
  },
});

const moveAssignments: ArticleCommandFactories['moveAssignments'] = (assignmentIds, beforeId) => ({
  labelKey: 'commands.moveAssignments',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const moved: ArticleAssignment[] = [];
    for (const id of new Set(assignmentIds)) {
      const a = b.assignment(id);
      if (a === undefined) return failResult('unknownAssignment', { id });
      moved.push(a);
    }
    const first = moved[0];
    if (first === undefined) return ok(b.build());
    const owner = first.owner;
    if (moved.some((a) => a.owner.kind !== owner.kind || a.owner.id !== owner.id)) {
      return failResult('differentOwners');
    }
    const movedIds = new Set(moved.map((a) => a.id));
    const all = b.assignmentsOfOwner(owner);
    if (beforeId !== null && (movedIds.has(beforeId) || !all.some((a) => a.id === beforeId))) {
      return failResult('invalidPosition', { id: beforeId });
    }
    const rest = all.filter((a) => !movedIds.has(a.id));
    // Verschobene behalten ihre bisherige relative Reihenfolge
    const block = all.filter((a) => movedIds.has(a.id));
    const at = beforeId === null ? rest.length : rest.findIndex((a) => a.id === beforeId);
    const order = [...rest.slice(0, at), ...block, ...rest.slice(at)];
    order.forEach((a, i) => {
      const sortIndex = (i + 1) * 10;
      if (a.sortIndex !== sortIndex) b.putAssignment({ ...a, sortIndex });
    });
    return ok(b.build());
  },
});

const removeAssignments: ArticleCommandFactories['removeAssignments'] = (assignmentIds) => ({
  labelKey: 'commands.removeAssignments',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    for (const id of new Set(assignmentIds)) {
      if (b.assignment(id) === undefined) return failResult('unknownAssignment', { id });
      b.removeAssignment(id);
    }
    return ok(b.build());
  },
});

const copyAssignments: ArticleCommandFactories['copyAssignments'] = (from, to) => ({
  labelKey: 'commands.copyAssignments',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    if (!ownerExists(b, from)) return failResult('ownerNotFound', { id: from.id });
    const sources = b.assignmentsOfOwner(from);
    for (const target of new Map(to.map((o) => [`${o.kind}\u0000${o.id}`, o])).values()) {
      if (target.kind === from.kind && target.id === from.id) continue;
      if (!ownerExists(b, target)) return failResult('ownerNotFound', { id: target.id });
      if (target.kind !== from.kind) return failResult('ownerKindMismatch', { id: target.id });
      if (
        b.assignmentsOfOwner(target).length + sources.length >
        ArticleLimits.maxAssignmentsPerOwner
      ) {
        return failResult('tooManyAssignments', { id: target.id });
      }
      let index = nextAssignmentSortIndex(b, target);
      for (const a of sources) {
        b.putAssignment({ ...a, id: generateId(), owner: target, sortIndex: index });
        index += 10;
      }
    }
    return ok(b.build());
  },
});

const upsertProjectArticles: ArticleCommandFactories['upsertProjectArticles'] = (articles) => ({
  labelKey: 'commands.upsertProjectArticles',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const checked: ArticleData[] = [];
    for (const a of articles) {
      const r = checkArticleInput(a);
      if (!r.ok) return r;
      checked.push(r.value);
    }
    for (const data of checked) upsertArticle(b, data, true, generateId);
    return ok(b.build());
  },
});

const updateProjectArticle: ArticleCommandFactories['updateProjectArticle'] = (
  articleId,
  data,
) => ({
  labelKey: 'commands.updateProjectArticle',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const current = b.article(articleId);
    if (current === undefined) return failResult('unknownArticle', { id: articleId });
    const r = checkArticleInput(data);
    if (!r.ok) return r;
    const clash = b.findArticleByKey(r.value);
    if (clash !== undefined && clash.id !== articleId) return failResult('keyInUse');
    b.putArticle({ ...keepCabinetMaterial(r.value, current), id: articleId });
    return ok(b.build());
  },
});

const deleteProjectArticles: ArticleCommandFactories['deleteProjectArticles'] = (ids) => ({
  labelKey: 'commands.deleteProjectArticles',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    if (ids === undefined) {
      // Alle unbenutzten; Zubehör verwendeter Artikel bleibt (sonst Warnung `accessoryMissing`)
      const used = new Set<string>();
      const material = usedCabinetMaterialArticles(state);
      for (const a of b.allArticles()) {
        if (b.assignmentsOfArticle(a.id).length === 0 && !material.has(a.id)) continue;
        used.add(a.id);
        for (const acc of a.accessories) {
          const t = b.findArticleByKey({
            manufacturer: acc.manufacturer === '' ? a.manufacturer : acc.manufacturer,
            orderNumber: acc.orderNumber,
          });
          if (t !== undefined) used.add(t.id);
        }
      }
      for (const a of b.allArticles()) if (!used.has(a.id)) b.removeArticle(a.id);
      return ok(b.build());
    }
    const material = usedCabinetMaterialArticles(state);
    for (const id of new Set(ids)) {
      if (b.article(id) === undefined) return failResult('unknownArticle', { id });
      if (b.assignmentsOfArticle(id).length > 0 || material.has(id)) {
        return failResult('articleInUse', { id });
      }
      b.removeArticle(id);
    }
    return ok(b.build());
  },
});

const setArticleSettings: ArticleCommandFactories['setArticleSettings'] = (patch) => ({
  labelKey: 'commands.setArticleSettings',
  prepare({ state }) {
    const variant = patch.activeVariant;
    if (
      variant !== undefined &&
      variant !== '' &&
      !new RegExp(ArticleLimits.variantPattern).test(variant)
    ) {
      return failResult('invalidVariant', { variant });
    }
    const after = {
      ...state.settings,
      articles: {
        ...state.settings.articles,
        ...(variant === undefined ? {} : { activeVariant: variant }),
        ...(patch.warnDevicesWithoutArticle === undefined
          ? {}
          : { warnDevicesWithoutArticle: patch.warnDevicesWithoutArticle }),
      },
    };
    return ok({
      changes: [{ kind: 'settings', id: ProjectSettingsId, before: state.settings, after }],
    });
  },
});

/**
 * Zuordnung eines Schienen- oder Kanalprofils (ADR 0078): Merkmal am gewählten Projektartikel setzen und an
 * allen anderen Projektartikeln desselben Profils entfernen. Ein Artikel gilt für höchstens ein Profil.
 */
export const assignCabinetMaterial: AssignCabinetMaterial = ({ profile, articleId }) => ({
  // Die Zuordnung ändert das Merkmal an Projektartikeln, der Undo-Text ist derselbe.
  labelKey: 'commands.updateProjectArticle',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const code = formatCabinetMaterialProfile(profile);
    if (parseCabinetMaterialProfile(code) === null) {
      return failResult('invalidArticle', { field: CabinetMaterialPropertyKey });
    }
    if (articleId !== null && b.article(articleId) === undefined) {
      return failResult('unknownArticle', { id: articleId });
    }
    for (const article of b.allArticles()) {
      const current = cabinetMaterialProfileOf(article);
      const marked = current !== null && formatCabinetMaterialProfile(current) === code;
      if (article.id === articleId) {
        if (article.properties[CabinetMaterialPropertyKey] === code) continue;
        const next = {
          ...article,
          properties: { ...article.properties, [CabinetMaterialPropertyKey]: code },
        };
        const checked = checkArticleInput(withoutId(next));
        if (!checked.ok) return checked;
        b.putArticle(next);
      } else if (marked) {
        const { [CabinetMaterialPropertyKey]: _mark, ...properties } = article.properties;
        b.putArticle({ ...article, properties });
      }
    }
    return ok(b.build());
  },
});

export const articleCommandFactories: ArticleCommandFactories = {
  assignArticle,
  updateAssignment,
  moveAssignments,
  removeAssignments,
  copyAssignments,
  upsertProjectArticles,
  updateProjectArticle,
  deleteProjectArticles,
  setArticleSettings,
};
export {
  assignArticle,
  updateAssignment,
  moveAssignments,
  removeAssignments,
  copyAssignments,
  upsertProjectArticles,
  updateProjectArticle,
  deleteProjectArticles,
  setArticleSettings,
};
