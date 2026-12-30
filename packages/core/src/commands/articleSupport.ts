import type { ArticleAssignment, ArticleData, ArticleOwnerRef } from '../contracts/articles';
import { ArticleLimits } from '../contracts/articles';
import type { EntityId } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import { validateArticleData } from '../articles/validateArticle';
import { CabinetMaterialPropertyKey } from '../contracts/cabinetMaterial';
import { canonicalEquals } from '../model/canonical';
import { ok } from '../result';
import type { ChangeBuilder } from './builder';
import { failResult } from './helpers';

/** Gibt es den Besitzer im Entwurf? */
export function ownerExists(b: ChangeBuilder, owner: ArticleOwnerRef): boolean {
  switch (owner.kind) {
    case 'device':
      return b.device(owner.id) !== undefined;
    case 'stripEntry':
      return b.get('stripEntry', owner.id) !== undefined;
    case 'terminalBridge':
      return b.get('terminalBridge', owner.id) !== undefined;
    case 'terminalType':
      return b.get('terminalType', owner.id) !== undefined;
    case 'cableType':
      return b.get('cableType', owner.id) !== undefined;
  }
}

/** Nächster `sortIndex` am Ende der Zuordnungen des Besitzers (Schritte von 10). */
export function nextAssignmentSortIndex(b: ChangeBuilder, owner: ArticleOwnerRef): number {
  let max = 0;
  for (const a of b.assignmentsOfOwner(owner)) if (a.sortIndex > max) max = a.sortIndex;
  return max + 10;
}

/** Artikeldaten prüfen und normalisieren (`reason: 'invalidArticle'`, bei den Funktionen `'invalidFunctions'`). */
export function checkArticleInput(data: unknown): EcadResult<ArticleData> {
  const r = validateArticleData(data);
  if (r.ok) return r;
  const field = r.error.params?.['field'];
  const detail = r.error.params?.['reason'];
  const functions = typeof field === 'string' && field.startsWith('article.functions');
  return failResult(functions ? 'invalidFunctions' : 'invalidArticle', {
    ...(typeof field === 'string' ? { field } : {}),
    ...(typeof detail === 'string' ? { detail } : {}),
  });
}

/** Menge, Mengenart, Zweck und Variante einer Zuordnung gegen Besitzer und Artikel prüfen. */
export function checkAssignmentFields(
  b: ChangeBuilder,
  a: Pick<ArticleAssignment, 'owner' | 'quantity' | 'quantityMode' | 'purpose' | 'variant'>,
  unit: ArticleData['unit'],
): EcadResult<void> {
  if (!Number.isInteger(a.quantity) || a.quantity < 1 || a.quantity > ArticleLimits.maxQuantity) {
    return failResult('invalidQuantity', { quantity: a.quantity });
  }
  if (a.variant !== '' && !new RegExp(ArticleLimits.variantPattern).test(a.variant)) {
    return failResult('invalidVariant', { variant: a.variant });
  }
  if (a.purpose === 'endPlate' && a.owner.kind !== 'terminalType') {
    return failResult('purposeNotAllowed', { purpose: a.purpose });
  }
  if (a.quantityMode === 'perCableLength') {
    const cableOwner =
      a.owner.kind === 'cableType' ||
      (a.owner.kind === 'device' && b.cableOfDevice(a.owner.id) !== undefined);
    if (!cableOwner || unit !== 'meter') {
      return failResult('quantityModeNotAllowed', { quantityMode: a.quantityMode });
    }
  }
  return ok(undefined);
}

/** Alle Zuordnungen (alle Varianten) von `from` auf `to` kopieren (neue IDs, Reihenfolge bleibt). */
export function copyOwnerAssignments(
  b: ChangeBuilder,
  from: ArticleOwnerRef,
  to: ArticleOwnerRef,
  generateId: () => EntityId,
): void {
  const sources = b.assignmentsOfOwner(from);
  if (sources.length === 0) return;
  let index = nextAssignmentSortIndex(b, to);
  for (const a of sources) {
    b.putAssignment({ ...a, id: generateId(), owner: to, sortIndex: index });
    index += 10;
  }
}

/**
 * Merkmal der Schienen und Kanäle (ADR 0078): Es setzt nur `assignCabinetMaterial`. Neue Daten (Eingabe,
 * Abgleich mit dem Stamm) übernehmen das Merkmal des vorhandenen Projektartikels und bringen keines mit.
 */
export function keepCabinetMaterial(
  data: ArticleData,
  existing: ArticleData | undefined,
): ArticleData {
  const mark = existing?.properties[CabinetMaterialPropertyKey];
  if (mark === data.properties[CabinetMaterialPropertyKey]) return data;
  const { [CabinetMaterialPropertyKey]: _incoming, ...rest } = data.properties;
  return {
    ...data,
    properties: mark === undefined ? rest : { ...rest, [CabinetMaterialPropertyKey]: mark },
  };
}

/** Gleiche fachliche Daten (ohne ID)? */
export function sameArticleData(a: ArticleData, b: ArticleData): boolean {
  const strip = (x: ArticleData): ArticleData => {
    const { id: _id, ...rest } = x as ArticleData & { id?: string };
    return rest;
  };
  return canonicalEquals(strip(a), strip(b));
}
